import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Member } from 'src/member/entities/member.entity';
import { MemberService } from 'src/member/member.service';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { MemberReportReasonDto } from './dto/create-member-report.dto';
import { MemberReport } from './entities/member-report.entity';
import { TontineService } from './tontine.service';

/** Signalements de membres. RolesGuard les réserve au bureau de la tontine. */
@Injectable()
export class MemberReportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly memberService: MemberService,
    private readonly tontineService: TontineService,
  ) {}

  /** Signalements en cours, du plus récent au plus ancien. */
  async findAll(tontineId: number) {
    const reports = await this.dataSource.getRepository(MemberReport).find({
      where: { tontine: { id: tontineId }, withdrawnAt: IsNull() },
      relations: ['member', 'author'],
      order: { id: 'DESC' },
    });
    return reports.map((report) => this.toResponse(report));
  }

  create(
    tontineId: number,
    memberId: number,
    dto: MemberReportReasonDto,
    username: string,
  ) {
    return this.save(
      this.dataSource.manager,
      tontineId,
      memberId,
      dto,
      username,
      false,
    );
  }

  /** Signale et exclut ensemble : si l'un échoue, rien n'est enregistré. */
  exclude(
    tontineId: number,
    memberId: number,
    dto: MemberReportReasonDto,
    username: string,
  ) {
    return this.dataSource.transaction(async (manager) => {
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
  }

  /** Le signalement quitte la liste, mais reste en base pour l'audit. */
  async withdraw(
    tontineId: number,
    reportId: number,
    username: string,
  ): Promise<{ success: true }> {
    await this.tontineService.assertTontineWritable(tontineId);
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
        'Vous ne pouvez pas retirer un signalement qui vous concerne.',
      );
    }
    await repository.update(reportId, {
      withdrawnAt: new Date(),
      withdrawnBy: { id: author.id },
    });
    return { success: true };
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
    const saved = await manager.getRepository(MemberReport).save({
      reason,
      description: description ?? null,
      excluded,
      createdAt: new Date(),
      withdrawnAt: null,
      tontine: { id: tontineId },
      member: { id: memberId },
      author: { id: author.id },
    });
    return this.toResponse({ ...saved, member, author } as MemberReport);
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
    return {
      id,
      reason,
      description,
      excluded,
      createdAt,
      member: person(report.member),
      author: person(report.author),
    };
  }
}
