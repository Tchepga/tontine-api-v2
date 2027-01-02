import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Member } from 'src/member/entities/member.entity';
import { MemberService } from 'src/member/member.service';
import { MailService } from 'src/mail/mail.service';
import { DataSource, EntityManager, IsNull, MoreThan, Not } from 'typeorm';
import { MemberReportReasonDto } from './dto/create-member-report.dto';
import { MemberReport } from './entities/member-report.entity';
import { MemberWarningCheck } from './entities/member-warning-check.entity';
import { Sanction } from './entities/sanction.entity';
import {
  REPORT_REASON_LABELS,
  ReportReason,
  SERIOUS_REASONS,
} from './enum/report-reason';
import { TontineService } from './tontine.service';

const DAY = 24 * 60 * 60 * 1000;
/** Temps laissé au membre pour contester avant le partage. */
export const CONTEST_DAYS = 7;
/** Au-delà, un signalement n'avertit plus les autres tontines. */
export const SHARE_DAYS = 365;
/** Profils qu'un président peut vérifier en 24 heures. */
export const WARNING_CHECKS_PER_DAY = 20;

/**
 * Avertir d'autres tontines crée une liste partagée de personnes : la CNIL
 * demande une analyse d'impact avant. Coupé tant que ce n'est pas activé.
 */
export const isSharingEnabled = () =>
  process.env.SHARED_MEMBER_REPORTS === 'true';

const EXCLUSION = 'EXCLUSION';
/** Types envoyés par l'application. */
const SERIOUS_SANCTIONS = ['SUSPENSION', EXCLUSION];

/** Seuls les faits graves avertissent les autres tontines. */
const isShared = (reason: ReportReason, excluded: boolean) =>
  isSharingEnabled() && (excluded || SERIOUS_REASONS.includes(reason));

export interface MemberWarning {
  /** Signalements, sans compter les sanctions. */
  reports: number;
  excluded: boolean;
  sanctioned: boolean;
}

/** Signalements de membres. RolesGuard réserve la liste au bureau. */
@Injectable()
export class MemberReportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly memberService: MemberService,
    private readonly tontineService: TontineService,
    private readonly mailService: MailService,
  ) {}

  /** Signalements en cours, du plus récent au plus ancien. */
  async findAll(tontineId: number) {
    const reports = await this.dataSource.getRepository(MemberReport).find({
      where: { tontine: { id: tontineId }, withdrawnAt: IsNull() },
      relations: ['member', 'author'],
      order: { id: 'DESC' },
    });
    return {
      shared: isSharingEnabled(),
      items: reports.map((report) => this.toResponse(report)),
    };
  }

  /**
   * Avertissement avant d'ajouter ce compte : combien de signalements, et s'il
   * a été exclu ou sanctionné. Ni motif, ni date, ni auteur, ni tontine. Le
   * compte est désigné par son identifiant exact : ni le nom ni le téléphone ne
   * prouvent une identité. Chaque consultation est enregistrée.
   */
  async findWarning(
    tontineId: number,
    username: string,
    viewerUsername: string,
  ): Promise<MemberWarning> {
    if (!isSharingEnabled()) {
      return { reports: 0, excluded: false, sanctioned: false };
    }
    const now = Date.now();
    await this.logCheck(tontineId, username, viewerUsername, now);
    const reports = await this.dataSource.getRepository(MemberReport).find({
      where: {
        member: { user: { username } },
        withdrawnAt: IsNull(),
        createdAt: MoreThan(new Date(now - SHARE_DAYS * DAY)),
      },
    });
    const shown = reports.filter(
      (report) =>
        report.shareFrom &&
        report.shareFrom.getTime() <= now &&
        (!report.contestedAt || report.maintainedAt) &&
        (!report.appealedAt || report.appealRejectedAt),
    );
    const sanctions = shown.filter((r) => r.reason === ReportReason.SANCTION);
    return {
      reports: shown.length - sanctions.length,
      excluded: shown.some((r) => r.excluded),
      sanctioned: sanctions.length > 0,
    };
  }

  /** Un compte inconnu est compté aussi : sinon, on pourrait en deviner. */
  private async logCheck(
    tontineId: number,
    username: string,
    viewerUsername: string,
    now: number,
  ): Promise<void> {
    const repository = this.dataSource.getRepository(MemberWarningCheck);
    const viewer = await this.findAuthor(viewerUsername);
    const checks = await repository.countBy({
      viewer: { id: viewer.id },
      createdAt: MoreThan(new Date(now - DAY)),
    });
    if (checks >= WARNING_CHECKS_PER_DAY) {
      throw new HttpException(
        'Trop de profils vérifiés en 24 heures. Réessayez demain.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const member = await this.dataSource
      .getRepository(Member)
      .findOneBy({ user: { username } });
    await repository.save({
      createdAt: new Date(now),
      tontine: { id: tontineId },
      viewer: { id: viewer.id },
      member: member && { id: member.id },
    });
  }

  /** Signalements partageables qui visent la personne connectée. */
  async findMine(username: string) {
    if (!isSharingEnabled()) return [];
    const reports = await this.dataSource.getRepository(MemberReport).find({
      where: { member: { user: { username } }, withdrawnAt: IsNull() },
      relations: ['tontine'],
      order: { id: 'DESC' },
    });
    return reports
      .filter(({ shareFrom }) => shareFrom)
      .map((report) => ({
        id: report.id,
        reason: report.reason,
        description: report.description,
        excluded: report.excluded,
        createdAt: report.createdAt,
        shareFrom: report.shareFrom,
        shareUntil: new Date(report.createdAt.getTime() + SHARE_DAYS * DAY),
        contestedAt: report.contestedAt,
        maintainedAt: report.maintainedAt,
        appealedAt: report.appealedAt,
        appealRejectedAt: report.appealRejectedAt,
        tontineTitle: report.tontine.title,
      }));
  }

  /** Une seule contestation : ensuite, le bureau retire ou maintient. */
  async contest(
    reportId: number,
    message: string,
    username: string,
  ): Promise<{ success: true }> {
    const repository = this.dataSource.getRepository(MemberReport);
    const report = await repository.findOne({
      where: {
        id: reportId,
        member: { user: { username } },
        withdrawnAt: IsNull(),
        contestedAt: IsNull(),
      },
    });
    if (!report) {
      throw new NotFoundException('Signalement introuvable ou déjà contesté.');
    }
    await repository.update(reportId, {
      contestedAt: new Date(),
      contestation: message,
    });
    return { success: true };
  }

  /**
   * Recours auprès de Thoua, une fois le signalement maintenu. Le partage
   * s'arrête jusqu'à la décision : `withdrawnAt` s'il est accepté,
   * `appealRejectedAt` s'il est refusé, saisis à la main en base.
   */
  async appeal(
    reportId: number,
    message: string,
    username: string,
  ): Promise<{ success: true }> {
    const repository = this.dataSource.getRepository(MemberReport);
    const report = await repository.findOneBy({
      id: reportId,
      member: { user: { username } },
      withdrawnAt: IsNull(),
      maintainedAt: Not(IsNull()),
      appealedAt: IsNull(),
    });
    if (!report) {
      throw new NotFoundException('Aucun recours possible sur ce signalement.');
    }
    await repository.update(reportId, {
      appealedAt: new Date(),
      appeal: message,
    });
    this.mailService
      .sendReportAppealEmail(reportId)
      .catch((error) => console.error(error));
    return { success: true };
  }

  async create(
    tontineId: number,
    memberId: number,
    dto: MemberReportReasonDto,
    username: string,
  ) {
    const report = await this.save(
      this.dataSource.manager,
      tontineId,
      memberId,
      dto,
      username,
      false,
    );
    this.inform(memberId, tontineId, dto, false);
    return report;
  }

  /** Signale et exclut ensemble : si l'un échoue, rien n'est enregistré. */
  async exclude(
    tontineId: number,
    memberId: number,
    dto: MemberReportReasonDto,
    username: string,
  ) {
    const report = await this.dataSource.transaction(async (manager) => {
      const report = await this.save(
        manager,
        tontineId,
        memberId,
        dto,
        username,
        true,
      );
      await this.tontineService.removeMember(tontineId, memberId, manager);
      return report;
    });
    this.inform(memberId, tontineId, dto, true);
    return report;
  }

  /** Le signalement quitte la liste, mais reste en base pour l'audit. */
  async withdraw(
    tontineId: number,
    reportId: number,
    username: string,
  ): Promise<{ success: true }> {
    const { author } = await this.assertCanDecide(
      tontineId,
      reportId,
      username,
    );
    await this.dataSource.getRepository(MemberReport).update(reportId, {
      withdrawnAt: new Date(),
      withdrawnBy: { id: author.id },
    });
    return { success: true };
  }

  /**
   * Après une contestation, le bureau confirme : le partage reprend. L'auteur
   * du signalement peut le retirer, mais pas juger la contestation.
   */
  async maintain(
    tontineId: number,
    reportId: number,
    username: string,
  ): Promise<{ success: true }> {
    const { author, report } = await this.assertCanDecide(
      tontineId,
      reportId,
      username,
    );
    if (author.id === report.author.id) {
      throw new ForbiddenException(
        'Un autre membre du bureau doit répondre à cette contestation.',
      );
    }
    if (!report.contestedAt || report.maintainedAt) {
      throw new BadRequestException('Aucune contestation en attente.');
    }
    await this.dataSource.getRepository(MemberReport).update(reportId, {
      maintainedAt: new Date(),
      maintainedBy: { id: author.id },
    });
    return { success: true };
  }

  /**
   * Une suspension ou une exclusion compte aussi dans l'avertissement, avec les
   * mêmes protections. Pas une amende ni un simple rappel : trop peu graves. À
   * appeler après chaque changement de la sanction. Un échec ne l'annule pas.
   */
  async syncSanction(
    tontineId: number,
    sanctionId: number,
    username: string,
  ): Promise<void> {
    try {
      const repository = this.dataSource.getRepository(MemberReport);
      const sanction = await this.dataSource.getRepository(Sanction).findOne({
        where: { id: sanctionId, tontine: { id: tontineId } },
        relations: ['sanctionedMembers'],
      });
      const member = sanction?.sanctionedMembers?.[0];
      const where = { sanctionId, tontine: { id: tontineId } };
      if (!member || !SERIOUS_SANCTIONS.includes(sanction.type)) {
        const author = await this.findAuthor(username);
        await repository.update(
          { ...where, withdrawnAt: IsNull() },
          { withdrawnAt: new Date(), withdrawnBy: { id: author.id } },
        );
        return;
      }
      const excluded = sanction.type === EXCLUSION;
      if (await repository.existsBy(where)) {
        await repository.update(where, { excluded });
        return;
      }
      if (!isSharingEnabled()) return;
      const dto = {
        reason: ReportReason.SANCTION,
        description: sanction.description.slice(0, 500),
      };
      await this.save(
        this.dataSource.manager,
        tontineId,
        member.id,
        dto,
        username,
        excluded,
        sanctionId,
      );
      this.inform(member.id, tontineId, dto, excluded);
    } catch (error) {
      console.error(error);
    }
  }

  /** Possible aussi sur une tontine clôturée : le membre peut y contester. */
  private async assertCanDecide(
    tontineId: number,
    reportId: number,
    username: string,
  ): Promise<{ author: Member; report: MemberReport }> {
    const repository = this.dataSource.getRepository(MemberReport);
    const report = await repository.findOne({
      where: {
        id: reportId,
        tontine: { id: tontineId },
        withdrawnAt: IsNull(),
      },
      relations: ['member', 'author'],
    });
    if (!report) {
      throw new NotFoundException('Signalement introuvable.');
    }
    const author = await this.findAuthor(username);
    if (author.id === report.member.id) {
      throw new ForbiddenException(
        'Vous ne pouvez pas décider d’un signalement qui vous concerne.',
      );
    }
    return { author, report };
  }

  private async save(
    manager: EntityManager,
    tontineId: number,
    memberId: number,
    { reason, description }: MemberReportReasonDto,
    username: string,
    excluded: boolean,
    sanctionId: number | null = null,
  ) {
    const tontine = await this.tontineService.assertTontineWritable(tontineId);
    const member = tontine.members.find((m) => m.id === memberId);
    if (!member) {
      throw new NotFoundException(
        "Ce membre n'appartient pas à cette tontine.",
      );
    }
    const author = await this.findAuthor(username);
    if (author.id === memberId) {
      throw new ForbiddenException(
        'Vous ne pouvez pas vous signaler vous-même.',
      );
    }
    const now = Date.now();
    const saved = await manager.getRepository(MemberReport).save({
      reason,
      description: description ?? null,
      excluded,
      sanctionId,
      createdAt: new Date(now),
      withdrawnAt: null,
      shareFrom: isShared(reason, excluded)
        ? new Date(now + CONTEST_DAYS * DAY)
        : null,
      tontine: { id: tontineId },
      member: { id: memberId },
      author: { id: author.id },
    });
    return this.toResponse({ ...saved, member, author } as MemberReport);
  }

  /**
   * Par e-mail si l'adresse est connue, sinon dans « Compte ». Pas par les
   * notifications de la tontine : tous ses membres les lisent. Un échec
   * n'annule pas le signalement.
   */
  private inform(
    memberId: number,
    tontineId: number,
    { reason }: MemberReportReasonDto,
    excluded: boolean,
  ): void {
    if (!isShared(reason, excluded)) return;
    const send = async () => {
      const member = await this.memberService.findOne(memberId);
      if (!member.email) return;
      const tontine = await this.tontineService.findOne(tontineId);
      await this.mailService.sendMemberReportEmail({
        to: member.email,
        firstname: member.firstname,
        tontineTitle: tontine.title,
        reason: REPORT_REASON_LABELS[reason],
        contestDays: CONTEST_DAYS,
      });
    };
    send().catch((error) => console.error(error));
  }

  private async findAuthor(username: string): Promise<Member> {
    const author = await this.memberService.findByUsername(username);
    if (!author) {
      throw new NotFoundException('Member not found');
    }
    return author;
  }

  /** Sans les coordonnées des membres. */
  private toResponse(report: MemberReport) {
    const person = ({ id, firstname, lastname }: Member) => ({
      id,
      firstname,
      lastname,
    });
    const { id, reason, description, excluded, createdAt } = report;
    const { contestedAt, contestation, maintainedAt } = report;
    return {
      id,
      reason,
      description,
      excluded,
      createdAt,
      contestedAt: contestedAt ?? null,
      contestation: contestation ?? null,
      maintainedAt: maintainedAt ?? null,
      member: person(report.member),
      author: person(report.author),
    };
  }
}
