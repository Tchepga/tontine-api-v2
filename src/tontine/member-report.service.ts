import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Member } from 'src/member/entities/member.entity';
import { MemberService } from 'src/member/member.service';
import { MailService } from 'src/mail/mail.service';
import { DataSource, EntityManager, IsNull, MoreThan } from 'typeorm';
import { MemberReportReasonDto } from './dto/create-member-report.dto';
import { MemberReport } from './entities/member-report.entity';
import { REPORT_REASON_LABELS } from './enum/report-reason';
import { TontineService } from './tontine.service';

const DAY = 24 * 60 * 60 * 1000;
/** Temps laissé au membre pour contester avant le partage. */
export const CONTEST_DAYS = 7;
/** Au-delà, un signalement n'avertit plus les autres tontines. */
export const SHARE_DAYS = 365;

/**
 * Avertir d'autres tontines crée une liste partagée de personnes : la CNIL
 * demande une analyse d'impact avant. Coupé tant que ce n'est pas activé.
 */
export const isSharingEnabled = () =>
  process.env.SHARED_MEMBER_REPORTS === 'true';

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
   * Avertissement avant d'ajouter ce compte : motif, date et exclusion, sans
   * texte libre, ni auteur, ni tontine d'origine. Le compte est désigné par son
   * identifiant exact : ni le nom ni le téléphone ne prouvent une identité.
   */
  async findWarnings(username: string) {
    if (!isSharingEnabled()) return [];
    const now = Date.now();
    const reports = await this.dataSource.getRepository(MemberReport).find({
      where: {
        member: { user: { username } },
        withdrawnAt: IsNull(),
        createdAt: MoreThan(new Date(now - SHARE_DAYS * DAY)),
      },
      order: { id: 'DESC' },
    });
    return reports
      .filter(
        ({ shareFrom, contestedAt, maintainedAt }) =>
          shareFrom &&
          shareFrom.getTime() <= now &&
          (!contestedAt || maintainedAt),
      )
      .map(({ reason, excluded, createdAt }) => ({
        reason,
        excluded,
        createdAt,
      }));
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
    this.inform(memberId, tontineId, dto);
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
    this.inform(memberId, tontineId, dto);
    return report;
  }

  /** Le signalement quitte la liste, mais reste en base pour l'audit. */
  async withdraw(
    tontineId: number,
    reportId: number,
    username: string,
  ): Promise<{ success: true }> {
    const author = await this.assertCanDecide(tontineId, reportId, username);
    await this.dataSource.getRepository(MemberReport).update(reportId, {
      withdrawnAt: new Date(),
      withdrawnBy: { id: author.id },
    });
    return { success: true };
  }

  /** Après une contestation, le bureau confirme : le partage reprend. */
  async maintain(
    tontineId: number,
    reportId: number,
    username: string,
  ): Promise<{ success: true }> {
    const author = await this.assertCanDecide(tontineId, reportId, username);
    await this.dataSource.getRepository(MemberReport).update(reportId, {
      maintainedAt: new Date(),
      maintainedBy: { id: author.id },
    });
    return { success: true };
  }

  /** Possible aussi sur une tontine clôturée : le membre peut y contester. */
  private async assertCanDecide(
    tontineId: number,
    reportId: number,
    username: string,
  ): Promise<Member> {
    const repository = this.dataSource.getRepository(MemberReport);
    const report = await repository.findOne({
      where: {
        id: reportId,
        tontine: { id: tontineId },
        withdrawnAt: IsNull(),
      },
      relations: ['member'],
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
    return author;
  }

  private async save(
    manager: EntityManager,
    tontineId: number,
    memberId: number,
    { reason, description }: MemberReportReasonDto,
    username: string,
    excluded: boolean,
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
      createdAt: new Date(now),
      withdrawnAt: null,
      shareFrom: isSharingEnabled() ? new Date(now + CONTEST_DAYS * DAY) : null,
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
  ): void {
    if (!isSharingEnabled()) return;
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
