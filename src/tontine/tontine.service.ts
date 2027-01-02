import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { User } from 'src/authentification/entities/user.entity';
import { Member } from 'src/member/entities/member.entity';
import { MemberService } from 'src/member/member.service';
import { ErrorCode } from 'src/shared/utilities/error-code';
import { removedBy } from 'src/shared/utilities/removable.entity';
import { DataSource, EntityManager, Not } from 'typeorm';
import { CreateDepositDto } from './dto/create-deposit.dto';
import {
  DEPOSITS_DEFAULT_LIMIT,
  DEPOSITS_DEFAULT_PAGE,
  DEPOSITS_MAX_LIMIT,
  DepositStatusFilter,
  GetDepositsQueryDto,
} from './dto/get-deposits-query.dto';
import { DepositType } from './enum/deposit-type';
import { PaginatedDepositsResponse } from './types/paginated-deposits';
import { CreatePotDistributionDto } from './dto/create-pot-distribution.dto';
import { CreateMeetingRapportDto } from './dto/create-meeting-rapport.dto';
import { CreateSanctionDto } from './dto/create-sanction.dto';
import {
  CreateConfigTontineDto,
  createToConfigTontineDtoToConfigTontine,
  CreateTontineDto,
  PartOrderDto,
} from './dto/create-tontine.dto';
import { UpdateTontineDto } from './dto/update-tontine.dto';
import { CashFlow } from './entities/cashflow.entity';
import { ConfigTontine } from './entities/config-tontine.entity';
import { Deposit } from './entities/deposit.entity';
import { MemberRole } from './entities/member-role.entity';
import { MemberSeniority } from './entities/member-seniority.entity';
import { PotDistribution } from './entities/pot-distribution.entity';
import { RapportMeeting } from './entities/rapport-meeting.entity';
import { RateMap } from './entities/rate-map.entity';
import { Sanction } from './entities/sanction.entity';
import { Tontine } from './entities/tontine.entity';
import { StatusDeposit } from './enum/status-deposit';
import { Action } from 'src/notification/utility/message-notification';
import {
  isTokenAccountActive,
  TokenPayload,
} from 'src/authentification/utility/session';
import { NotificationService } from 'src/notification/notification.service';
import { TypeNotification } from 'src/notification/enum/type-notification';
import { SystemType } from './enum/system-type';
import { PartOrder } from './entities/part-order.entity';
import { CreateMemberDto } from 'src/member/dto/create-member.dto';
import { isMemberOfTontine } from './utilities/service.helper';
import {
  buildClosureReport,
  closureReportPdf,
  closureReportText,
} from './utilities/closure-report.helper';
import { saveRapportFile } from './utilities/rapport-file.helper';
import {
  distributeFund,
  fundDueFor,
  fundOf,
  periodKey,
  roundToCents,
} from './utilities/fund.helper';
import {
  pendingPot,
  SeniorityShare,
  shareBySeniority,
} from './utilities/seniority.helper';
import { hasDuplicateTontineTitle } from './utilities/tontine-title.helper';
import { RestartTontineDto } from './dto/restart-tontine.dto';
import { TontineStatus } from './enum/tontine-status';
import {
  ClosureSnapshot,
  ClosureSummaryResponse,
  MemberClosureShare,
  MemberContribution,
} from './types/closure-snapshot';

/** La base, ou la transaction en cours. */
type Repositories = Pick<EntityManager, 'getRepository'>;

interface MemberDepositStats {
  totalApproved: number;
  totalPending: number;
  totalRejected: number;
  depositCount: number;
  lastDeposit: Date | null;
}

@Injectable()
export class TontineService {
  private readonly logger = new Logger(TontineService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly memberService: MemberService,
    private readonly notificationService: NotificationService,
  ) { }

  async findByMember(username: string): Promise<Tontine[]> {
    const member = await this.memberService.findByUsername(username);
    if (!member) {
      return [];
    }
    const tontines = await this.findTontineByMember(member);
    return Promise.all(
      tontines.map((tontine) => this.withTontineScopedRoles(tontine)),
    );
  }

  async create(createTontineDto: CreateTontineDto): Promise<any> {
    const queryRunner = this.dataSource.createQueryRunner();

    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const config = createToConfigTontineDtoToConfigTontine(
        createTontineDto.config,
      );
      this.assertFundConfig(config);
      const configTontine = await queryRunner.manager.save(config);

      const cashflow = new CashFlow();
      cashflow.amount = 0;
      cashflow.currency = createTontineDto.currency;
      cashflow.dividendes = 0;
      const cashflowSaved = await queryRunner.manager.save(cashflow);

      const members = await Promise.all(
        createTontineDto.members.map(async (memberDto) => {
          const memberFind = await this.memberService.findByUsername(
            this.memberService.buildUsernameForMember(
              memberDto.firstname,
              memberDto.lastname,
            ),
          );
          if (!memberFind) {
            return await this.memberService.create({
              ...memberDto,
            });
          }
          return memberFind;
        }),
      );

      await this.assertUniqueTitleForMembers(
        createTontineDto.title,
        members.map((member) => member.id),
      );

      const tontine = new Tontine();
      tontine.title = createTontineDto.title.trim();
      tontine.legacy = createTontineDto.legacy;
      tontine.cashFlow = cashflowSaved;
      tontine.config = configTontine;
      tontine.members = members;
      tontine.status = TontineStatus.ACTIVE;
      await queryRunner.manager.save(tontine);

      // just the first member is the president
      const roleMember = new MemberRole();
      roleMember.role = Role.PRESIDENT;
      roleMember.user = members[0].user;
      roleMember.tontine = tontine;
      await queryRunner.manager.save(roleMember);

      await queryRunner.commitTransaction();
      return {
        ...tontine,
        members: tontine.members.map((member) => ({
          ...member,
          user: { username: member.user.username, roles: member.user.roles },
        })),
      };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      if (err instanceof HttpException) {
        throw err;
      }
      console.error(err);
      throw new HttpException(err, 500);
    } finally {
      // you need to release a queryRunner which was manually instantiated
      await queryRunner.release();
    }
  }

  findTontineByMember(member: Member): Promise<Tontine[]> {
    const tontines = this.dataSource.getRepository(Tontine).find({
      where: { isActive: true },
      relations: [
        'members',
        'members.user',
        'config',
        'config.partOrders',
        'config.partOrders.member',
        'config.partOrders.member.user',
        'cashFlow',
      ],
    });
    return tontines.then((tontines) =>
      tontines.filter((tontine) =>
        tontine.members.find((m) => m.id === member.id),
      ),
    );
  }

  private async assertUniqueTitleForMembers(
    title: string,
    memberIds: number[],
    excludeTontineId?: number,
  ): Promise<void> {
    const tontines = await this.dataSource.getRepository(Tontine).find({
      where: { isActive: true },
      relations: ['members'],
    });

    if (
      hasDuplicateTontineTitle(
        tontines,
        title,
        memberIds,
        excludeTontineId,
      )
    ) {
      throw new ConflictException({
        message: 'Une tontine avec ce nom existe déjà.',
        errorCode: ErrorCode.TONTINE_TITLE_ALREADY_EXISTS,
      });
    }
  }

  /** Vérifie l'appartenance à une tontine avant accès aux ressources scopées. */
  async assertIsMemberOfTontine(
    tontineId: number,
    username: string,
  ): Promise<Tontine> {
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    if (!isMemberOfTontine(tontine, username)) {
      throw new ForbiddenException(
        "Vous n'êtes pas membre de cette tontine.",
      );
    }
    return tontine;
  }

  /** Bloque toute écriture sur une tontine clôturée. */
  async assertTontineWritable(tontineId: number): Promise<Tontine> {
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    if (tontine.status === TontineStatus.CLOSED) {
      throw new BadRequestException({
        message: 'Cette tontine est clôturée et ne peut plus être modifiée.',
        errorCode: ErrorCode.TONTINE_CLOSED,
      });
    }
    return tontine;
  }

  /**
   * Clôture la tontine et range son rapport avec ceux des réunions. Les champs
   * de la tontine sont aussi à la racine de la réponse : c'est là que l'app les
   * lit.
   */
  async closeTontine(
    tontineId: number,
    username: string,
  ): Promise<
    Tontine & { tontine: Tontine; closureSummary: ClosureSummaryResponse }
  > {
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    if (tontine.status === TontineStatus.CLOSED) {
      throw new BadRequestException({
        message: 'Cette tontine est déjà clôturée.',
        errorCode: ErrorCode.TONTINE_ALREADY_CLOSED,
      });
    }

    const memberShares = await this.computeMemberShares(tontine);
    const closedAt = new Date();
    const closureSnapshot: ClosureSnapshot = {
      remainingBalance: tontine.cashFlow.amount,
      currency: tontine.cashFlow.currency,
      cashflowAmount: tontine.cashFlow.amount,
      dividendes: tontine.cashFlow.dividendes,
      memberShares,
    };

    const rapport = await this.buildClosureRapport(
      tontine,
      username,
      closedAt,
      closureSnapshot,
    );

    // Tout ou rien, et une seule fois même si deux demandes arrivent ensemble.
    await this.dataSource.transaction(async (manager) => {
      const { affected } = await manager.getRepository(Tontine).update(
        { id: tontineId, status: Not(TontineStatus.CLOSED) },
        { status: TontineStatus.CLOSED, closedAt, closureSnapshot },
      );
      if (!affected) {
        throw new BadRequestException({
          message: 'Cette tontine est déjà clôturée.',
          errorCode: ErrorCode.TONTINE_ALREADY_CLOSED,
        });
      }
      await manager.getRepository(RapportMeeting).save(rapport);
    });

    const saved = await this.withTontineScopedRoles(
      Object.assign(tontine, {
        status: TontineStatus.CLOSED,
        closedAt,
        closureSnapshot,
      }),
    );
    return {
      ...saved,
      tontine: saved,
      closureSummary: this.buildClosureSummary(saved),
    };
  }

  private async buildClosureRapport(
    tontine: Tontine,
    username: string,
    closedAt: Date,
    snapshot: ClosureSnapshot,
  ): Promise<RapportMeeting> {
    const author = await this.memberService.findByUsername(username);
    if (!author) {
      throw new NotFoundException('Member not found');
    }
    const report = buildClosureReport({
      tontineTitle: tontine.title,
      closedAt,
      closedBy: `${author.firstname ?? ''} ${author.lastname ?? ''}`.trim(),
      openingBalance: tontine.cashFlow.openingBalance,
      history: tontine.openingHistory,
      deposits: await this.getDepositsForTontine(tontine.cashFlow.id),
      distributions: await this.dataSource
        .getRepository(PotDistribution)
        .find({
          where: { cashFlow: { id: tontine.cashFlow.id } },
          relations: ['recipient'],
        }),
      partOrders: tontine.config?.partOrders ?? [],
      loopPeriod: tontine.config?.loopPeriod,
      snapshot,
    });

    const rapport = new RapportMeeting();
    rapport.title = report.title;
    rapport.content = closureReportText(report);
    rapport.author = author;
    rapport.tontine = tontine;
    rapport.createdAt = closedAt;
    try {
      rapport.attachmentFilename = await saveRapportFile(
        'rapport-de-cloture.pdf',
        await closureReportPdf(report),
      );
    } catch (error) {
      // Le texte suffit : un disque plein ne doit pas empêcher la clôture.
      this.logger.error('PDF du rapport de clôture non créé', error);
    }
    return rapport;
  }

  async getClosureSummary(
    tontineId: number,
    username: string,
  ): Promise<ClosureSummaryResponse> {
    const tontine = await this.assertIsMemberOfTontine(tontineId, username);
    if (tontine.status !== TontineStatus.CLOSED) {
      throw new BadRequestException({
        message: 'Le récapitulatif de clôture est disponible uniquement pour une tontine clôturée.',
        errorCode: ErrorCode.TONTINE_NOT_CLOSED,
      });
    }
    if (!tontine.closureSnapshot) {
      throw new NotFoundException('Récapitulatif de clôture introuvable.');
    }
    return this.buildClosureSummary(tontine);
  }

  async restartTontine(
    tontineId: number,
    restartDto: RestartTontineDto,
  ): Promise<Tontine> {
    const source = await this.findOne(tontineId);
    if (!source) {
      throw new NotFoundException('Tontine not found');
    }
    if (source.status !== TontineStatus.CLOSED) {
      throw new BadRequestException({
        message: 'Seule une tontine clôturée peut être relancée.',
        errorCode: ErrorCode.TONTINE_NOT_CLOSED,
      });
    }

    const carryOverCash = restartDto.carryOverCash ?? true;
    const reliquat = source.closureSnapshot?.remainingBalance ?? 0;
    const newTitle =
      restartDto.name?.trim() || `${source.title} (suite)`;

    await this.assertUniqueTitleForMembers(
      newTitle,
      source.members.map((member) => member.id),
    );

    const sourceConfig = await this.dataSource
      .getRepository(ConfigTontine)
      .findOne({
        where: { id: source.config.id },
        relations: ['rateMaps'],
      });
    if (!sourceConfig) {
      throw new NotFoundException('Config not found');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const config = this.cloneConfig(sourceConfig);
      const configSaved = await queryRunner.manager.save(config);

      const cashflow = new CashFlow();
      cashflow.currency = source.cashFlow.currency;
      cashflow.dividendes = 0;
      cashflow.openingBalance = carryOverCash ? reliquat : 0;
      cashflow.amount = cashflow.openingBalance;
      const cashflowSaved = await queryRunner.manager.save(cashflow);

      const newTontine = new Tontine();
      newTontine.title = newTitle;
      newTontine.legacy = source.legacy;
      newTontine.config = configSaved;
      newTontine.cashFlow = cashflowSaved;
      newTontine.members = [...source.members];
      newTontine.status = TontineStatus.ACTIVE;
      newTontine.parentTontineId = source.id;
      newTontine.isSelected = false;

      const tontineSaved = await queryRunner.manager.save(newTontine);

      const memberRoleRepo = queryRunner.manager.getRepository(MemberRole);
      const sourceRoles = await memberRoleRepo.find({
        where: { tontine: { id: source.id } },
        relations: ['user'],
      });

      for (const sourceRole of sourceRoles) {
        const memberRole = new MemberRole();
        memberRole.user = sourceRole.user;
        memberRole.tontine = tontineSaved;
        memberRole.role = sourceRole.role;
        await memberRoleRepo.save(memberRole);
      }

      // Un an de plus, et l'argent reçu à la clôture comme argent de départ.
      const bySeniority = (source.closureSnapshot?.memberShares ?? []).filter(
        (share) =>
          share.seniorityYears != null &&
          source.members.some((member) => member.id === share.memberId),
      );
      for (const share of bySeniority) {
        await queryRunner.manager.getRepository(MemberSeniority).save({
          tontineId: tontineSaved.id,
          memberId: share.memberId,
          years: share.seniorityYears + 1,
          openingCapital: carryOverCash ? share.shareAmount : 0,
        });
      }

      await queryRunner.commitTransaction();
      return this.findOneWithScopedRoles(tontineSaved.id);
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  private buildClosureSummary(tontine: Tontine): ClosureSummaryResponse {
    const snapshot = tontine.closureSnapshot;
    return {
      tontineId: tontine.id,
      closedAt: tontine.closedAt,
      remainingBalance: snapshot.remainingBalance,
      currency: snapshot.currency,
      memberShares: snapshot.memberShares,
    };
  }

  private cloneConfig(source: ConfigTontine): ConfigTontine {
    const config = new ConfigTontine();
    config.defaultLoanRate = source.defaultLoanRate;
    config.defaultLoanDuration = source.defaultLoanDuration;
    config.loopPeriod = source.loopPeriod;
    config.minLoanAmount = source.minLoanAmount;
    config.countPersonPerMovement = source.countPersonPerMovement;
    config.movementType = source.movementType;
    config.countMaxMember = source.countMaxMember;
    config.systemType = source.systemType;
    config.contributionPerShare = source.contributionPerShare;
    config.fundEnabled = source.fundEnabled;
    config.fundPerShare = source.fundPerShare;
    config.reminderMissingDepositsEnabled =
      source.reminderMissingDepositsEnabled;
    config.reminderDaysBefore = source.reminderDaysBefore;
    config.potDistributionEnabled = source.potDistributionEnabled;
    config.savingsChallengeEnabled = source.savingsChallengeEnabled;
    config.rateMaps =
      source.rateMaps?.map((rateMap) => {
        const entity = new RateMap();
        entity.rate = rateMap.rate;
        entity.maxAmount = rateMap.maxAmount;
        entity.minAmount = rateMap.minAmount;
        return entity;
      }) ?? [];
    return config;
  }

  async getMembersContributions(
    tontineId: number,
    username: string,
  ): Promise<MemberContribution[]> {
    const tontine = await this.assertIsMemberOfTontine(tontineId, username);
    const deposits = await this.getDepositsForTontine(tontine.cashFlow.id);
    const statsByMember = this.aggregateDepositsByMember(deposits);

    const totalContributions = tontine.members.reduce(
      (acc, member) => acc + (statsByMember.get(member.id)?.totalApproved ?? 0),
      0,
    );
    const remainingBalance = tontine.cashFlow.amount;
    const memberCount = tontine.members.length;
    const bySeniority = await this.computeSeniorityShares(
      tontine,
      deposits,
      false,
    );

    return tontine.members.map((member) => {
      const stats = statsByMember.get(member.id) ?? {
        totalApproved: 0,
        totalPending: 0,
        totalRejected: 0,
        depositCount: 0,
        lastDeposit: null,
      };
      const { shareAmount, sharePercent } = this.computeShareAmounts(
        stats.totalApproved,
        totalContributions,
        remainingBalance,
        memberCount,
      );

      return {
        memberId: member.id,
        firstname: member.firstname,
        lastname: member.lastname,
        username: member.user?.username ?? '',
        totalApproved: stats.totalApproved,
        totalPending: stats.totalPending,
        totalRejected: stats.totalRejected,
        depositCount: stats.depositCount,
        lastDeposit: stats.lastDeposit?.toISOString() ?? null,
        sharePercent,
        shareAmount,
        ...bySeniority?.get(member.id),
      };
    });
  }

  private async getDepositsForTontine(cashFlowId: number): Promise<Deposit[]> {
    return this.dataSource.getRepository(Deposit).find({
      where: { cashFlow: { id: cashFlowId } },
      relations: ['author', 'author.user'],
    });
  }

  private aggregateDepositsByMember(
    deposits: Deposit[],
  ): Map<number, MemberDepositStats> {
    const statsByMember = new Map<number, MemberDepositStats>();

    for (const deposit of deposits) {
      const memberId = deposit.author.id;
      const stats = statsByMember.get(memberId) ?? {
        totalApproved: 0,
        totalPending: 0,
        totalRejected: 0,
        depositCount: 0,
        lastDeposit: null,
      };

      stats.depositCount += 1;

      switch (deposit.status) {
        case StatusDeposit.APPROVED:
          stats.totalApproved += deposit.amount;
          break;
        case StatusDeposit.PENDING:
          stats.totalPending += deposit.amount;
          break;
        case StatusDeposit.REJECTED:
          stats.totalRejected += deposit.amount;
          break;
      }

      if (
        !stats.lastDeposit ||
        deposit.creationDate > stats.lastDeposit
      ) {
        stats.lastDeposit = deposit.creationDate;
      }

      statsByMember.set(memberId, stats);
    }

    return statsByMember;
  }

  private computeShareAmounts(
    totalApproved: number,
    totalContributions: number,
    remainingBalance: number,
    memberCount: number,
  ): { shareAmount: number; sharePercent: number } {
    let shareAmount = 0;
    let sharePercent = 0;

    if (totalContributions > 0) {
      sharePercent = (totalApproved / totalContributions) * 100;
      shareAmount = (totalApproved / totalContributions) * remainingBalance;
    } else if (memberCount > 0) {
      sharePercent = 100 / memberCount;
      shareAmount = remainingBalance / memberCount;
    }

    return {
      shareAmount: Math.round(shareAmount * 100) / 100,
      sharePercent: Math.round(sharePercent * 100) / 100,
    };
  }

  private async computeMemberShares(
    tontine: Tontine,
  ): Promise<MemberClosureShare[]> {
    const deposits = await this.getDepositsForTontine(tontine.cashFlow.id);
    const statsByMember = this.aggregateDepositsByMember(deposits);

    const totalContributions = tontine.members.reduce(
      (acc, member) => acc + (statsByMember.get(member.id)?.totalApproved ?? 0),
      0,
    );
    const remainingBalance = tontine.cashFlow.amount;
    const memberCount = tontine.members.length;
    const bySeniority = await this.computeSeniorityShares(
      tontine,
      deposits,
      true,
    );

    return tontine.members.map((member) => {
      const totalDeposits = statsByMember.get(member.id)?.totalApproved ?? 0;
      const { shareAmount, sharePercent } = this.computeShareAmounts(
        totalDeposits,
        totalContributions,
        remainingBalance,
        memberCount,
      );

      return {
        memberId: member.id,
        firstname: member.firstname,
        lastname: member.lastname,
        totalDeposits,
        shareAmount,
        sharePercent,
        ...bySeniority?.get(member.id),
      };
    });
  }

  /**
   * Parts selon l'ancienneté, ou `null` si la tontine n'en tient pas compte. À
   * la clôture, toute la caisse est partagée ; avant, le pot en cours est mis
   * de côté.
   */
  private async computeSeniorityShares(
    tontine: Tontine,
    deposits: Deposit[],
    closing: boolean,
  ): Promise<Map<number, SeniorityShare> | null> {
    const seniorities = await this.dataSource
      .getRepository(MemberSeniority)
      .find({ where: { tontineId: tontine.id } });
    if (!seniorities.length) {
      return null;
    }
    const members = tontine.members.map((member) => {
      const seniority = seniorities.find((s) => s.memberId === member.id);
      const fund = deposits
        .filter(
          (d) =>
            d.author.id === member.id && d.status === StatusDeposit.APPROVED,
        )
        .reduce((acc, d) => acc + fundOf(d), 0);
      return {
        memberId: member.id,
        years: seniority?.years ?? 1,
        capital: (seniority?.openingCapital ?? 0) + fund,
      };
    });
    let cash = tontine.cashFlow.amount;
    if (!closing) {
      const distributions = await this.dataSource
        .getRepository(PotDistribution)
        .find({ where: { cashFlow: { id: tontine.cashFlow.id } } });
      cash -= pendingPot(deposits, distributions, tontine.config.loopPeriod);
    }
    return new Map(
      shareBySeniority(members, roundToCents(cash)).map((s) => [s.memberId, s]),
    );
  }

  /** Une tontine désactivée est introuvable, en lecture comme en écriture. */
  findOne(id: number): Promise<Tontine> {
    return this.getTontineQueryBuilder()
      .innerJoinAndSelect('members.user', 'user')
      .where('tontine.id = :id AND tontine.isActive = true', { id })
      .getOne();
  }

  /** Version destinée aux réponses client : rôles = MemberRole de la tontine. */
  async findOneWithScopedRoles(id: number): Promise<Tontine> {
    const tontine = await this.findOne(id);
    if (!tontine) {
      return tontine;
    }
    return this.withTontineScopedRoles(tontine);
  }

  async addMember(id: number, memberId: number): Promise<Tontine> {
    await this.assertTontineWritable(id);
    const tontine = await this.findOne(id);
    if (!tontine) {
      throw new HttpException('Tontine not found', 404);
    }

    const member = await this.dataSource.getRepository(Member).findOne({
      where: { id: memberId },
      relations: ['user'],
    });
    if (!member) {
      throw new HttpException(ErrorCode.NOT_FOUND, 404);
    }

    if (tontine.members.find((m) => m.id === member.id)) {
      throw new HttpException(ErrorCode.ALREADY_EXISTS, 400);
    }

    tontine.members.push(member);
    await this.dataSource.getRepository(Tontine).save(tontine);

    // Rôle dans la tontine (source de vérité pour les droits)
    const existingRoles = await this.getMemberRoles(
      member.user.username,
      id,
    );
    if (existingRoles.length === 0) {
      await this.addMemberWithRole(id, member.user.username, Role.TONTINARD);
    }

    return this.findOneWithScopedRoles(id);
  }

  async update(id: number, updateTontineDto: UpdateTontineDto) {
    await this.assertTontineWritable(id);
    const tontine = await this.findOne(id);
    if (!tontine) {
      throw new HttpException('Tontine not found', 404);
    }

    if (updateTontineDto.title != null) {
      await this.assertUniqueTitleForMembers(
        updateTontineDto.title,
        tontine.members.map((member) => member.id),
        id,
      );
      updateTontineDto.title = updateTontineDto.title.trim();
    }

    const history = updateTontineDto.openingHistory;
    const withdrawn = (history?.withdrawals ?? []).reduce(
      (acc, { amount }) => acc + amount,
      0,
    );
    if (history && roundToCents(withdrawn) > history.total) {
      throw new BadRequestException('Les retraits dépassent le total.');
    }

    return this.dataSource.getRepository(Tontine).save({
      ...tontine,
      ...updateTontineDto,
      members: tontine.members,
    });
  }

  /**
   * Retire la tontine de l'application sans rien effacer : versements, rôles et
   * rapports restent en base pour l'audit, avec l'auteur et la date.
   */
  async deactivate(id: number, username: string): Promise<{ success: true }> {
    const member = await this.memberService.findByUsername(username);
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    const { affected } = await this.dataSource.getRepository(Tontine).update(
      { id, isActive: true },
      {
        isActive: false,
        deactivatedAt: new Date(),
        deactivatedBy: { id: member.id },
      },
    );
    if (!affected) {
      throw new NotFoundException('Tontine not found');
    }
    return { success: true };
  }

  async getRapports(id: number, username: string) {
    await this.assertIsMemberOfTontine(id, username);
    return this.dataSource.getRepository(RapportMeeting).find({
      where: { tontine: { id } },
      relations: ['author', 'author.user'],
    });
  }

  async createRapport(
    id: number,
    username: string,
    rapport: CreateMeetingRapportDto,
  ): Promise<any> {
    await this.assertTontineWritable(id);
    const tontine = await this.assertIsMemberOfTontine(id, username);

    const member = tontine.members.find((m) => m.user.username === username);
    if (!member) {
      throw new HttpException('Member not found', 404);
    }

    const rapportMeeting = new RapportMeeting();
    rapportMeeting.content = rapport.content;
    rapportMeeting.title = rapport.title;
    rapportMeeting.author = member;
    rapportMeeting.tontine = tontine;
    rapportMeeting.createdAt = new Date();
    rapportMeeting.attachmentFilename = rapport.attachmentFilename;

    return this.dataSource.getRepository(RapportMeeting).save(rapportMeeting);
  }

  async updateRapport(
    tontineId: number,
    rapportId: number,
    rapport: CreateMeetingRapportDto,
    username: string,
  ) {
    await this.assertTontineWritable(tontineId);
    await this.assertIsMemberOfTontine(tontineId, username);

    const rapportMeeting = await this.dataSource
      .getRepository(RapportMeeting)
      .findOne({
        where: { id: rapportId, tontine: { id: tontineId } },
      });
    if (!rapportMeeting) {
      throw new HttpException('Rapport not found', 404);
    }

    return this.dataSource.getRepository(RapportMeeting).save({
      ...rapportMeeting,
      // La pièce jointe n'est enregistrée qu'à la création.
      title: rapport.title,
      content: rapport.content,
      updatedAt: new Date(),
    });
  }

  async removeRapport(
    tontineId: number,
    rapportId: number,
    username: string,
  ) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.assertIsMemberOfTontine(tontineId, username);

    const rapportMeeting = await this.dataSource
      .getRepository(RapportMeeting)
      .findOne({ where: { id: rapportId, tontine: { id: tontineId } } });
    if (!rapportMeeting) {
      throw new HttpException('Rapport not found', 404);
    }

    await this.dataSource
      .getRepository(RapportMeeting)
      .update(rapportId, removedBy(this.memberIdOf(tontine, username)));
    return { id: rapportId };
  }

  async getRapport(tontineId: number, rapportId: number, username: string) {
    await this.assertIsMemberOfTontine(tontineId, username);
    return this.dataSource.getRepository(RapportMeeting).findOne({
      where: { id: rapportId, tontine: { id: tontineId } },
      relations: ['author', 'author.user'],
    });
  }

  async getSanctions(id: number, username: string) {
    await this.assertIsMemberOfTontine(id, username);
    const sanctions = await this.dataSource.getRepository(Sanction).find({
      where: { tontine: { id } },
      relations: ['sanctionedMembers', 'sanctionedMembers.user'],
      order: { id: 'DESC' },
    });
    return sanctions.map((sanction) => this.toSanctionResponse(sanction));
  }

  async createSanction(tontineId: number, sanctionDto: CreateSanctionDto) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }

    const member = tontine.members.find((m) => m.id === sanctionDto.memberId);
    if (!member) {
      throw new NotFoundException('Member associated not found');
    }

    const sanction = new Sanction();
    sanction.type = sanctionDto.type;
    sanction.description = sanctionDto.description;
    sanction.startDate = sanctionDto?.startDate ?? new Date();
    if (sanctionDto.endDate) {
      sanction.endDate = sanctionDto.endDate;
    }
    sanction.sanctionedMembers = [member];
    sanction.tontine = tontine;

    const saved = await this.dataSource.getRepository(Sanction).save(sanction);
    return this.toSanctionResponse(saved);
  }

  /** L'application attend un seul membre, dans `gulty`. */
  private toSanctionResponse(sanction: Sanction) {
    const { id, type, description, startDate, endDate } = sanction;
    return {
      id,
      type,
      description,
      startDate,
      endDate,
      gulty: sanction.sanctionedMembers?.[0] ?? null,
    };
  }

  async updateSanction(
    id: number,
    sanctionId: number,
    sanctionDto: CreateSanctionDto,
  ) {
    await this.assertTontineWritable(id);
    const tontine = await this.findOne(id);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }

    const sanction = await this.dataSource
      .getRepository(Sanction)
      .findOne({ where: { id: sanctionId, tontine: { id } } });
    if (!sanction) {
      throw new NotFoundException('Sanction not found');
    }

    return this.dataSource.getRepository(Sanction).save({
      ...sanction,
      type: sanctionDto.type ?? sanction.type,
      description: sanctionDto.description ?? sanction.description,
      startDate: sanctionDto.startDate ?? sanction.startDate,
      endDate: sanctionDto.endDate ?? sanction.endDate,
    });
  }

  async removeSanction(id: number, sanctionId: number, username: string) {
    await this.assertTontineWritable(id);
    const tontine = await this.findOne(id);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }

    const sanction = await this.dataSource
      .getRepository(Sanction)
      .findOne({ where: { id: sanctionId, tontine: { id } } });
    if (!sanction) {
      throw new NotFoundException('Sanction not found');
    }

    await this.dataSource
      .getRepository(Sanction)
      .update(sanctionId, removedBy(this.memberIdOf(tontine, username)));
    return { id: sanctionId };
  }

  private memberIdOf(tontine: Tontine, username: string): number | undefined {
    return tontine.members.find((m) => m.user?.username === username)?.id;
  }

  private getTontineQueryBuilder() {
    return this.dataSource
      .getRepository(Tontine)
      .createQueryBuilder('tontine')
      .innerJoinAndSelect('tontine.members', 'members')
      .innerJoinAndSelect('tontine.config', 'config')
      .innerJoinAndSelect('tontine.cashFlow', 'cashFlow')
      .leftJoinAndSelect('config.partOrders', 'partOrders')
      .leftJoinAndSelect('partOrders.member', 'partMember')
      .leftJoinAndSelect('partMember.user', 'partMemberUser');
  }

  // deposit part
  async createDeposit(
    tontineId: number,
    createDepositDto: CreateDepositDto,
    status: StatusDeposit,
    user: User,
  ) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.assertIsMemberOfTontine(tontineId, user.username);

    const author = tontine.members.find(
      (m) => m.id === createDepositDto.memberId,
    );
    if (!author) {
      throw new NotFoundException("Ce membre n'appartient pas à cette tontine.");
    }

    const deposit = new Deposit();
    deposit.amount = createDepositDto.amount;
    deposit.author = author;
    deposit.creationDate = createDepositDto.creationDate
      ? new Date(createDepositDto.creationDate)
      : new Date();
    deposit.reasons = createDepositDto.reasons;
    deposit.status = status;
    deposit.cashFlow = tontine.cashFlow;
    deposit.currency = createDepositDto.currency;
    deposit.fundDue = fundDueFor(tontine.config, author.id);
    deposit.fundAmount = 0;

    const depositSaved = await this.changeDeposits(tontine, async (manager) => {
      const saved = await manager.getRepository(Deposit).save(deposit);
      await this.redistributeFund(manager, tontine, saved, saved.author.id, [
        saved.creationDate,
      ]);
      if (status === StatusDeposit.APPROVED) {
        await this.recalculateCashflow(tontine.cashFlow.id, manager);
      }
      return saved;
    });

    this.notificationService.create({
      action: Action.CREATE,
      depositId: depositSaved.id,
      memberId: depositSaved.author.id,
      tontineId: tontine.id,
      type: TypeNotification.DEPOSIT,
    },
      user
    );

    return depositSaved;
  }

  /**
   * Versement, fonds et solde changent ensemble ou pas du tout. Le verrou sur la
   * caisse fait passer deux modifications simultanées l'une après l'autre.
   */
  private changeDeposits<T>(
    tontine: Tontine,
    change: (manager: Repositories) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.getRepository(CashFlow).findOne({
        where: { id: tontine.cashFlow.id },
        lock: { mode: 'pessimistic_write' },
      });
      return change(manager);
    });
  }

  /**
   * Après un changement sur `changed`, répartit de nouveau le fonds entre les
   * versements de ce membre, pour les périodes des dates données.
   */
  private async redistributeFund(
    manager: Repositories,
    tontine: Tontine,
    changed: Deposit,
    authorId: number | undefined,
    dates: Date[],
  ) {
    if (!authorId) {
      return;
    }
    const { loopPeriod } = tontine.config;
    const repository = manager.getRepository(Deposit);
    const deposits = await repository.find({
      where: {
        cashFlow: { id: tontine.cashFlow.id },
        author: { id: authorId },
      },
    });
    for (const key of new Set(dates.map((d) => periodKey(d, loopPeriod)))) {
      const updated = distributeFund(
        deposits.filter((d) => periodKey(d.creationDate, loopPeriod) === key),
      );
      for (const deposit of updated) {
        await repository.save(deposit);
        if (deposit.id === changed.id) {
          changed.fundAmount = deposit.fundAmount;
        }
      }
    }
  }

  private assertFundConfig(config: ConfigTontine) {
    if (config.fundEnabled && !(config.fundPerShare > 0)) {
      throw new BadRequestException(
        'Indiquez le montant du fonds par part pour activer le fonds.',
      );
    }
  }

  /** Solde = report d'une tontine précédente + versements validés - pots remis. */
  private async recalculateCashflow(
    cashFlowId: number,
    manager: Repositories = this.dataSource,
  ) {
    const deposits = await manager.getRepository(Deposit).find({
      where: { cashFlow: { id: cashFlowId } },
    });
    const totalDeposit = deposits
      .filter((deposit) => deposit.status === StatusDeposit.APPROVED)
      .reduce((acc, deposit) => acc + deposit.amount, 0);

    const cashflow = await manager
      .getRepository(CashFlow)
      .findOne({ where: { id: cashFlowId } });
    if (!cashflow) {
      throw new NotFoundException('Cashflow not found');
    }
    const distributions = await manager.getRepository(PotDistribution).find({
      where: { cashFlow: { id: cashFlowId } },
    });
    const totalDistributed = distributions.reduce(
      (acc, { amount }) => acc + amount,
      0,
    );
    const balance =
      (cashflow.openingBalance ?? 0) + totalDeposit - totalDistributed;
    // Au centime près : les additions décimales laissent des résidus.
    cashflow.amount = roundToCents(balance);
    await manager.getRepository(CashFlow).save(cashflow);
  }

  async updateDeposit(
    id: number,
    depositId: number,
    deposit: CreateDepositDto,
    user: User,
    canManageDeposits: boolean,
  ) {
    await this.assertTontineWritable(id);
    const tontine = await this.assertIsMemberOfTontine(id, user.username);

    const depositSaved = await this.changeDeposits(tontine, async (manager) => {
      const depositFind = await manager
        .getRepository(Deposit)
        .findOne({
          where: { id: depositId, cashFlow: { id: tontine.cashFlow.id } },
          relations: ['author', 'author.user'],
        });
      if (!depositFind) {
        throw new NotFoundException('Deposit not found');
      }
      if (!canManageDeposits) {
        if (depositFind.author?.user?.username !== user.username) {
          throw new ForbiddenException(
            'Vous ne pouvez modifier que vos propres versements.',
          );
        }
        // La validation revient au bureau.
        deposit.status = StatusDeposit.PENDING;
      }

      if (deposit.amount && depositFind.amount !== deposit.amount) {
        depositFind.status = StatusDeposit.PENDING;
        deposit.status = StatusDeposit.PENDING;
      }

      const previousDate = depositFind.creationDate;
      if (deposit.amount != null) {
        depositFind.amount = deposit.amount;
      }
      if (deposit.reasons != null) {
        depositFind.reasons = deposit.reasons;
      }
      if (deposit.currency != null) {
        depositFind.currency = deposit.currency;
      }
      if (deposit.creationDate) {
        depositFind.creationDate = new Date(deposit.creationDate);
      }
      if (deposit.status != null) {
        depositFind.status = deposit.status;
      }

      const saved = await manager.getRepository(Deposit).save(depositFind);
      await this.redistributeFund(manager, tontine, saved, saved.author?.id, [
        previousDate,
        saved.creationDate,
      ]);
      await this.recalculateCashflow(tontine.cashFlow.id, manager);
      return saved;
    });

    this.notificationService.create({
      action: Action.UPDATE,
      depositId: depositSaved.id,
      memberId: depositSaved.author.id,
      tontineId: tontine.id,
      type: TypeNotification.DEPOSIT,
    },
      user
    );

    return depositSaved;
  }

  async updateDepositStatus(
    id: number,
    depositId: number,
    status: StatusDeposit,
    user: User,
  ) {
    await this.assertTontineWritable(id);
    const tontine = await this.assertIsMemberOfTontine(id, user.username);

    const depositSaved = await this.changeDeposits(tontine, async (manager) => {
      const deposit = await manager.getRepository(Deposit).findOne({
        where: { id: depositId, cashFlow: { id: tontine.cashFlow.id } },
        relations: ['author'],
      });
      if (!deposit) {
        throw new NotFoundException('Deposit not found');
      }
      deposit.status = status;
      const saved = await manager.getRepository(Deposit).save(deposit);
      await this.redistributeFund(manager, tontine, saved, saved.author?.id, [
        saved.creationDate,
      ]);
      await this.recalculateCashflow(tontine.cashFlow.id, manager);
      return saved;
    });

    this.notificationService.create(
      {
        action: Action.UPDATE,
        depositId: depositSaved.id,
        memberId: depositSaved.author.id,
        tontineId: tontine.id,
        type: TypeNotification.DEPOSIT,
      },
      user,
    );

    return depositSaved;
  }

  async removeDeposit(id: number, depositId: number, user: User) {
    await this.assertTontineWritable(id);
    const tontine = await this.assertIsMemberOfTontine(id, user.username);

    const member = await this.memberService.findByUsername(user.username);
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    const removed = await this.changeDeposits(tontine, async (manager) => {
      const deposit = await manager.getRepository(Deposit).findOne({
        where: { id: depositId, cashFlow: { id: tontine.cashFlow.id } },
        relations: ['author'],
      });
      if (!deposit) {
        throw new NotFoundException('Deposit not found');
      }
      const { author, creationDate } = deposit;
      await manager.getRepository(Deposit).update(depositId, removedBy(member.id));
      await this.redistributeFund(manager, tontine, deposit, author?.id, [
        creationDate,
      ]);
      await this.recalculateCashflow(tontine.cashFlow.id, manager);
      return { id: depositId, authorId: author?.id ?? member.id };
    });

    this.notificationService.create({
      action: Action.DELETE,
      depositId: removed.id,
      memberId: removed.authorId,
      tontineId: tontine.id,
      type: TypeNotification.DEPOSIT,
    },
      user
    );

    return { id: removed.id };
  }

  /** Remises du pot, de la plus récente à la plus ancienne. */
  async getDistributions(tontineId: number, username: string) {
    const tontine = await this.assertIsMemberOfTontine(tontineId, username);
    const distributions = await this.dataSource
      .getRepository(PotDistribution)
      .find({
        where: { cashFlow: { id: tontine.cashFlow.id } },
        relations: ['recipient', 'distributedBy'],
        order: { period: 'DESC', id: 'DESC' },
      });
    return distributions.map((d) => this.toDistributionResponse(d));
  }

  async createDistribution(
    tontineId: number,
    dto: CreatePotDistributionDto,
    user: User,
  ) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.assertIsMemberOfTontine(
      tontineId,
      user.username,
    );
    if (!tontine.config.potDistributionEnabled) {
      throw new BadRequestException(
        "L'enregistrement de la remise du pot n'est pas activé.",
      );
    }
    const recipient = tontine.members.find((m) => m.id === dto.recipientId);
    if (!recipient) {
      throw new NotFoundException("Ce membre n'appartient pas à cette tontine.");
    }

    const distribution = new PotDistribution();
    distribution.amount = roundToCents(dto.amount);
    distribution.currency = tontine.cashFlow.currency;
    distribution.period = new Date(dto.period);
    distribution.distributedAt = new Date();
    distribution.confirmedAt = null;
    distribution.notes = dto.notes?.trim() || null;
    distribution.recipient = recipient;
    distribution.distributedBy =
      tontine.members.find((m) => m.user?.username === user.username) ?? null;
    distribution.cashFlow = tontine.cashFlow;

    const saved = await this.changeDeposits(tontine, async (manager) => {
      const repository = manager.getRepository(PotDistribution);
      const { loopPeriod } = tontine.config;
      const key = periodKey(distribution.period, loopPeriod);
      const received = await repository.find({
        where: {
          cashFlow: { id: tontine.cashFlow.id },
          recipient: { id: recipient.id },
        },
      });
      if (received.some((d) => periodKey(d.period, loopPeriod) === key)) {
        throw new ConflictException(
          'Le pot de ce membre est déjà noté pour cette période.',
        );
      }
      const cashFlow = await manager
        .getRepository(CashFlow)
        .findOne({ where: { id: tontine.cashFlow.id } });
      if (distribution.amount > cashFlow.amount) {
        throw new BadRequestException('Le pot dépasse le solde de la caisse.');
      }
      const created = await repository.save(distribution);
      await this.recalculateCashflow(tontine.cashFlow.id, manager);
      return created;
    });

    this.notifyDistribution(
      Action.CREATE,
      tontine,
      user,
      `Le pot a été remis à ${recipient.firstname} ${recipient.lastname}`,
    );
    return this.toDistributionResponse(saved);
  }

  /** Seul le bénéficiaire peut confirmer qu'il a reçu le pot. */
  async confirmDistribution(
    tontineId: number,
    distributionId: number,
    user: User,
  ) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.assertIsMemberOfTontine(
      tontineId,
      user.username,
    );
    const repository = this.dataSource.getRepository(PotDistribution);
    const distribution = await repository.findOne({
      where: { id: distributionId, cashFlow: { id: tontine.cashFlow.id } },
      relations: ['recipient', 'recipient.user', 'distributedBy'],
    });
    if (!distribution) {
      throw new NotFoundException('Remise introuvable.');
    }
    if (distribution.recipient.user?.username !== user.username) {
      throw new ForbiddenException(
        'Seul le bénéficiaire peut confirmer la réception du pot.',
      );
    }
    if (!distribution.confirmedAt) {
      distribution.confirmedAt = new Date();
      await repository.update(distribution.id, {
        confirmedAt: distribution.confirmedAt,
      });
      const { firstname, lastname } = distribution.recipient;
      this.notifyDistribution(
        Action.UPDATE,
        tontine,
        user,
        `${firstname} ${lastname} a confirmé avoir reçu le pot`,
      );
    }
    return this.toDistributionResponse(distribution);
  }

  /** Annule une remise notée par erreur : son montant revient dans le solde. */
  async removeDistribution(
    tontineId: number,
    distributionId: number,
    user: User,
  ) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.assertIsMemberOfTontine(
      tontineId,
      user.username,
    );
    await this.changeDeposits(tontine, async (manager) => {
      const repository = manager.getRepository(PotDistribution);
      const distribution = await repository.findOne({
        where: { id: distributionId, cashFlow: { id: tontine.cashFlow.id } },
      });
      if (!distribution) {
        throw new NotFoundException('Remise introuvable.');
      }
      await repository.update(
        distributionId,
        removedBy(this.memberIdOf(tontine, user.username)),
      );
      await this.recalculateCashflow(tontine.cashFlow.id, manager);
    });
    this.notifyDistribution(
      Action.DELETE,
      tontine,
      user,
      'Une remise du pot a été annulée',
    );
    return { id: distributionId };
  }

  /**
   * Type « deposit » : les versions déjà installées de l'application ne savent
   * pas lire un nouveau type. Un échec n'annule pas la remise.
   */
  private notifyDistribution(
    action: Action,
    tontine: Tontine,
    user: User,
    message: string,
  ) {
    Promise.resolve(
      this.notificationService.create(
        { action, tontineId: tontine.id, type: TypeNotification.DEPOSIT },
        user,
        message,
      ),
    ).catch((error) => console.error(error));
  }

  /** Sans les coordonnées des membres. */
  private toDistributionResponse(distribution: PotDistribution) {
    const person = (member: Member | null) =>
      member && {
        id: member.id,
        firstname: member.firstname,
        lastname: member.lastname,
      };
    const { id, amount, currency, period, distributedAt, confirmedAt, notes } =
      distribution;
    return {
      id,
      amount,
      currency,
      period,
      distributedAt,
      confirmedAt,
      notes,
      recipient: person(distribution.recipient),
      distributedBy: person(distribution.distributedBy),
    };
  }

  async setSelectedTontine(id: number, username: string) {
    const member = await this.memberService.findByUsername(username);
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    const tontine = await this.findOne(id);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }

    tontine.isSelected = true;
    return this.dataSource.getRepository(Tontine).save(tontine);
  }

  async getDeposits(
    id: number,
    username: string,
    query: GetDepositsQueryDto = {},
  ): Promise<PaginatedDepositsResponse> {
    const tontine = await this.assertIsMemberOfTontine(id, username);

    const page = query.page ?? DEPOSITS_DEFAULT_PAGE;
    const limit = Math.min(
      query.limit ?? DEPOSITS_DEFAULT_LIMIT,
      DEPOSITS_MAX_LIMIT,
    );

    const qb = this.dataSource
      .getRepository(Deposit)
      .createQueryBuilder('deposit')
      .leftJoinAndSelect('deposit.author', 'author')
      .leftJoinAndSelect('deposit.cashFlow', 'cashFlow')
      .leftJoinAndSelect('author.user', 'user')
      .where('deposit.cashFlowId = :cashFlowId', {
        cashFlowId: tontine.cashFlow.id,
      });

    if (query.status) {
      qb.andWhere('deposit.status = :status', {
        status: this.mapDepositStatusFilter(query.status),
      });
    }

    if (query.type === DepositType.FOND) {
      qb.andWhere('LOWER(deposit.reasons) LIKE :fondPrefix', {
        fondPrefix: 'fond%',
      });
    } else if (query.type === DepositType.COTISATION) {
      qb.andWhere(
        '(deposit.reasons IS NULL OR LOWER(deposit.reasons) NOT LIKE :fondPrefix)',
        { fondPrefix: 'fond%' },
      );
    }

    const search = query.search?.trim();
    if (search) {
      qb.andWhere(
        '(LOWER(author.firstname) LIKE :search OR LOWER(author.lastname) LIKE :search)',
        { search: `%${search.toLowerCase()}%` },
      );
    }

    qb.orderBy('deposit.creationDate', 'DESC')
      // Beaucoup de versements ont la même date : sans second tri, une page
      // peut répéter ou sauter des lignes.
      .addOrderBy('deposit.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [[items, total], fundTotal] = await Promise.all([
      qb.getManyAndCount(),
      this.fundTotalOf(tontine.cashFlow.id),
    ]);

    return {
      items,
      total,
      page,
      limit,
      hasMore: page * limit < total,
      fundTotal,
    };
  }

  /** Anciens versements « Fond » et parts retenues sur les cotisations. */
  private async fundTotalOf(cashFlowId: number): Promise<number> {
    const deposits = await this.dataSource.getRepository(Deposit).find({
      select: { id: true, amount: true, reasons: true, fundAmount: true },
      where: { cashFlow: { id: cashFlowId }, status: StatusDeposit.APPROVED },
    });
    return roundToCents(
      deposits.reduce((total, deposit) => total + fundOf(deposit), 0),
    );
  }

  private mapDepositStatusFilter(
    status: DepositStatusFilter,
  ): StatusDeposit {
    if (status === 'VALIDATED') {
      return StatusDeposit.APPROVED;
    }
    return status as StatusDeposit;
  }

  async updateConfig(id: number, updateConfigDto: CreateConfigTontineDto) {
    await this.assertTontineWritable(id);
    const tontine = await this.findOne(id);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    const config = await this.dataSource
      .getRepository(ConfigTontine)
      .findOne({
        where: { id: tontine.config.id },
        relations: ['rateMaps'],
      });
    if (!config) {
      throw new NotFoundException('Config not found');
    }

    if (updateConfigDto.defaultLoanRate !== undefined)
      config.defaultLoanRate = updateConfigDto.defaultLoanRate;
    if (updateConfigDto.defaultLoanDuration !== undefined)
      config.defaultLoanDuration = updateConfigDto.defaultLoanDuration;
    if (updateConfigDto.loopPeriod !== undefined)
      config.loopPeriod = updateConfigDto.loopPeriod;
    if (updateConfigDto.minLoanAmount !== undefined)
      config.minLoanAmount = updateConfigDto.minLoanAmount;
    if (updateConfigDto.countPersonPerMovement !== undefined)
      config.countPersonPerMovement = updateConfigDto.countPersonPerMovement;
    if (updateConfigDto.movementType !== undefined)
      config.movementType = updateConfigDto.movementType;
    if (updateConfigDto.countMaxMember !== undefined)
      config.countMaxMember = updateConfigDto.countMaxMember;
    if (updateConfigDto.systemType) {
      config.systemType = updateConfigDto.systemType;
    }
    if (updateConfigDto.contributionPerShare !== undefined)
      config.contributionPerShare = updateConfigDto.contributionPerShare;
    if (updateConfigDto.fundEnabled != null)
      config.fundEnabled = updateConfigDto.fundEnabled;
    if (updateConfigDto.fundPerShare !== undefined)
      config.fundPerShare = updateConfigDto.fundPerShare;
    if (updateConfigDto.reminderMissingDepositsEnabled != null)
      config.reminderMissingDepositsEnabled =
        updateConfigDto.reminderMissingDepositsEnabled;
    if (updateConfigDto.reminderDaysBefore != null)
      config.reminderDaysBefore = updateConfigDto.reminderDaysBefore;
    if (updateConfigDto.potDistributionEnabled != null)
      config.potDistributionEnabled = updateConfigDto.potDistributionEnabled;
    if (updateConfigDto.savingsChallengeEnabled != null)
      config.savingsChallengeEnabled = updateConfigDto.savingsChallengeEnabled;
    this.assertFundConfig(config);

    // L'application ne reçoit pas les taux enregistrés : sa liste ne contient
    // que des ajouts. Une liste vide ou absente ne supprime donc rien.
    const rateMaps = [...(config.rateMaps ?? [])];
    for (const { rate, minAmount, maxAmount } of updateConfigDto.rateMaps ??
      []) {
      const exists = rateMaps.some(
        (r) =>
          r.rate === rate &&
          r.minAmount === minAmount &&
          r.maxAmount === maxAmount,
      );
      if (!exists) {
        rateMaps.push(
          Object.assign(new RateMap(), { rate, minAmount, maxAmount }),
        );
      }
    }
    config.rateMaps = rateMaps;

    return this.dataSource.getRepository(ConfigTontine).save(config);
  }

  /**
   * Remplace user.roles (global) par les rôles MemberRole de cette tontine
   * pour l'affichage client. Ne pas persister User après cet appel.
   */
  private async withTontineScopedRoles(tontine: Tontine): Promise<Tontine> {
    if (!tontine?.members?.length) {
      return tontine;
    }

    const memberRoles = await this.dataSource.getRepository(MemberRole).find({
      where: { tontine: { id: tontine.id } },
      relations: ['user'],
    });

    const rolesByUsername = new Map<string, Role[]>();
    for (const memberRole of memberRoles) {
      const username = memberRole.user?.username;
      if (!username) {
        continue;
      }
      const key = username.toLowerCase();
      const roles = rolesByUsername.get(key) ?? [];
      roles.push(memberRole.role);
      rolesByUsername.set(key, roles);
    }

    for (const member of tontine.members) {
      if (!member.user?.username) {
        continue;
      }
      const scopedRoles = rolesByUsername.get(
        member.user.username.toLowerCase(),
      );
      member.user.roles =
        scopedRoles?.length > 0 ? [...scopedRoles] : [Role.TONTINARD];
    }

    return tontine;
  }

  /** Faux si le compte du jeton a été supprimé. */
  isTokenAccountActive(payload: TokenPayload): Promise<boolean> {
    return isTokenAccountActive(this.dataSource, payload);
  }

  /** Aucun rôle sur une tontine désactivée : RolesGuard refuse donc l'accès. */
  async getMemberRoles(
    username: string,
    tontineId: number,
  ): Promise<MemberRole[]> {
    return this.dataSource.getRepository(MemberRole).find({
      where: {
        user: { username },
        tontine: { id: tontineId, isActive: true },
      },
      relations: ['user', 'tontine'],
    });
  }

  async getMemberRole(
    username: string,
    tontineId: number,
  ): Promise<MemberRole> {
    const roles = await this.getMemberRoles(username, tontineId);
    return roles[0] ?? null;
  }

  async addMemberWithRole(
    tontineId: number,
    username: string,
    role: Role,
  ): Promise<MemberRole> {
    const memberRole = new MemberRole();
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    memberRole.tontine = tontine;
    const user = await this.dataSource.getRepository(User).findOne({
      where: { username },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    memberRole.user = user;
    memberRole.role = role;

    return this.dataSource.getRepository(MemberRole).save(memberRole);
  }

  async updateMemberRoles(
    tontineId: number,
    memberId: number,
    roles: Role[],
  ): Promise<{ roles: Role[] }> {
    await this.assertTontineWritable(tontineId);
    const uniqueRoles = [...new Set(roles)];
    if (uniqueRoles.length === 0) {
      throw new BadRequestException('Au moins un rôle est requis.');
    }

    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine introuvable.');
    }

    const member = tontine.members?.find((m) => m.id === memberId);
    if (!member?.user) {
      throw new NotFoundException(
        "Ce membre n'appartient pas à cette tontine.",
      );
    }

    const memberRoleRepo = this.dataSource.getRepository(MemberRole);
    const existing = await this.getMemberRoles(
      member.user.username,
      tontineId,
    );
    if (existing.length > 0) {
      await memberRoleRepo.remove(existing);
    }

    const saved = await Promise.all(
      uniqueRoles.map((role) => {
        const memberRole = new MemberRole();
        memberRole.user = member.user;
        memberRole.tontine = tontine;
        memberRole.role = role;
        return memberRoleRepo.save(memberRole);
      }),
    );

    return { roles: saved.map((memberRole) => memberRole.role) };
  }

  async removeMember(
    tontineId: number,
    memberId: number,
    manager: Repositories = this.dataSource,
  ) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    const member = await this.dataSource.getRepository(Member).findOne({
      where: { id: memberId },
      relations: ['user'],
    });
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    const memberRoles = await this.getMemberRoles(
      member.user.username,
      tontineId,
    );
    if (memberRoles.length > 0) {
      await manager.getRepository(MemberRole).remove(memberRoles);
    }
    tontine.members = tontine.members.filter((m) => m.id !== memberId);
    return manager.getRepository(Tontine).save(tontine);
  }

  async createPartOrder(tontineId: number, data: PartOrderDto) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    const member = await this.memberService.findOne(data.memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    const partOrder = new PartOrder();
    partOrder.member = member;
    partOrder.order = data.order;
    partOrder.period = data.period;
    partOrder.config = tontine.config;
    return this.dataSource.getRepository(PartOrder).save(partOrder);
  }

  async updatePartOrder(tontineId: number, partOrderId: number, data: PartOrderDto) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    const partOrder = await this.dataSource.getRepository(PartOrder).findOne({
      where: { id: partOrderId, config: { id: tontine.config.id } },
    });
    if (!partOrder) {
      throw new NotFoundException('Part order not found');
    }
    const member = await this.memberService.findOne(data.memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    partOrder.member = member;
    partOrder.order = data.order;
    partOrder.period = data.period;
    return this.dataSource.getRepository(PartOrder).save(partOrder);
  }

  async deletePartOrder(tontineId: number, partOrderId: number) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    const partOrder = await this.dataSource.getRepository(PartOrder).findOne({
      where: { id: partOrderId, config: { id: tontine.config.id } },
    });
    if (!partOrder) {
      throw new NotFoundException('Part order not found');
    }
    return this.dataSource.getRepository(PartOrder).delete(partOrderId);
  }

  async getPartOrder(tontineId: number) {
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    return this.dataSource.getRepository(PartOrder).find({
      where: {
        config: { id: tontine.config.id },
      },
      relations: ['member', 'member.user'],
    });
  }

  async addMemberFromScratch(tontineId: number, data: CreateMemberDto) {
    await this.assertTontineWritable(tontineId);
    const tontine = await this.findOne(tontineId);
    if (!tontine) {
      throw new NotFoundException('Tontine not found');
    }
    const member =
      (await this.memberService.findByUsername(
        this.memberService.buildUsernameForMember(
          data.firstname,
          data.lastname,
        ),
      )) ?? (await this.memberService.create(data));

    return this.addMember(tontineId, member.id);
  }
}
