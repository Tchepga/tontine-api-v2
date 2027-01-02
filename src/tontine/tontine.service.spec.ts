import { MemberSeniority } from './entities/member-seniority.entity';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import * as fs from 'fs';
import { PotDistribution } from './entities/pot-distribution.entity';
import { RapportMeeting } from './entities/rapport-meeting.entity';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { NotificationService } from 'src/notification/notification.service';
import { Role } from '../authentification/entities/roles/roles.enum';
import { User } from '../authentification/entities/user.entity';
import { MemberService } from '../member/member.service';
import {
  CreateConfigTontineDto,
  CreateTontineDto,
} from './dto/create-tontine.dto';
import { Currency } from './enum/shared';
import { StatusDeposit } from './enum/status-deposit';
import { DepositType } from './enum/deposit-type';
import { SystemType } from './enum/system-type';
import { TontineStatus } from './enum/tontine-status';
import { TontineService } from './tontine.service';
import { ErrorCode } from '../shared/utilities/error-code';

describe('TontineService', () => {
  let service: TontineService;
  let memberService: MemberService;
  let dataSource: DataSource;

  const mockQueryBuilder = {
    innerJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
    getManyAndCount: jest.fn(),
  };

  const createMockRepository = () => ({
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
    delete: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
  });

  const mockDataSource = {
    createQueryRunner: jest.fn().mockReturnValue({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        save: jest.fn(),
      },
    }),
    getRepository: jest.fn().mockReturnValue(createMockRepository()),
    transaction: jest.fn((run) => run(mockDataSource)),
  };

  const mockMemberService = {
    findByUsername: jest.fn(),
    buildUsernameForMember: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  };

  const mockNotificationService = {
    create: jest.fn(),
    notify: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TontineService,
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        {
          provide: MemberService,
          useValue: mockMemberService,
        },
        {
          provide: NotificationService,
          useValue: mockNotificationService,
        },
      ],
    }).compile();

    service = module.get<TontineService>(TontineService);
    memberService = module.get<MemberService>(MemberService);
    dataSource = module.get<DataSource>(DataSource);

    // Reset all mocks before each test
    jest.clearAllMocks();
    const repository = createMockRepository();
    repository.find.mockResolvedValue([]);
    mockDataSource.getRepository.mockReturnValue(repository);
    mockDataSource.createQueryRunner.mockReturnValue({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        save: jest.fn(),
      },
    });
  });

  describe('create', () => {
    it('should create a new tontine with members', async () => {
      const createTontineDto: CreateTontineDto = {
        title: 'Test Tontine',
        legacy: 'Test Legacy',
        currency: 'EUR',
        members: [
          {
            email: 'test@test.com',
            password: 'test',
            firstname: 'test',
            lastname: 'test',
            phone: 'test',
            country: 'FR',
          },
        ],
        config: {
          defaultLoanRate: 5,
          defaultLoanDuration: 30,
          loopPeriod: 'MONTHLY',
          minLoanAmount: 1000,
          countPersonPerMovement: 1,
          movementType: 'CUMULATIVE',
          countMaxMember: 10,
          systemType: SystemType.PART,
          rateMaps: [],
        },
      };

      const mockMember = {
        id: 1,
        user: { username: 'test', roles: ['TONTINARD'] },
      };

      mockMemberService.buildUsernameForMember.mockReturnValue('test.test');
      mockMemberService.findByUsername.mockResolvedValue(null);
      mockMemberService.create.mockResolvedValue(mockMember);
      mockDataSource.getRepository().find.mockResolvedValue([]);
      mockDataSource.getRepository().save.mockImplementation((entity) => ({
        ...entity,
        id: 1,
      }));

      const result = await service.create(createTontineDto);

      expect(result).toBeDefined();
      expect(result.title).toBe(createTontineDto.title);
      expect(result.members).toHaveLength(1);
    });

    it('should reject duplicate title for the same member', async () => {
      const createTontineDto: CreateTontineDto = {
        title: 'Familiale',
        legacy: 'Test Legacy',
        currency: 'EUR',
        members: [
          {
            email: 'test@test.com',
            password: 'test',
            firstname: 'test',
            lastname: 'test',
            phone: 'test',
            country: 'FR',
          },
        ],
        config: {
          defaultLoanRate: 5,
          defaultLoanDuration: 30,
          loopPeriod: 'MONTHLY',
          minLoanAmount: 1000,
          countPersonPerMovement: 1,
          movementType: 'CUMULATIVE',
          countMaxMember: 10,
          systemType: SystemType.PART,
          rateMaps: [],
        },
      };

      const mockMember = {
        id: 1,
        user: { username: 'test', roles: ['TONTINARD'] },
      };

      mockMemberService.buildUsernameForMember.mockReturnValue('test.test');
      mockMemberService.findByUsername.mockResolvedValue(mockMember);
      mockDataSource.getRepository().find.mockResolvedValue([
        {
          id: 2,
          title: 'familiale',
          members: [{ id: 1 }],
        },
      ]);

      await expect(service.create(createTontineDto)).rejects.toMatchObject({
        response: {
          errorCode: ErrorCode.TONTINE_TITLE_ALREADY_EXISTS,
        },
      });
    });
  });

  describe('getRapports', () => {
    it('should return all rapports for a tontine', async () => {
      const mockRapports = [
        { id: 1, title: 'Rapport 1' },
        { id: 2, title: 'Rapport 2' },
      ];

      mockQueryBuilder.getOne.mockResolvedValue({
        id: 1,
        members: [{ user: { username: 'testuser' } }],
      });
      mockDataSource.getRepository().find.mockResolvedValue(mockRapports);

      const result = await service.getRapports(1, 'testuser');
      expect(result).toEqual(mockRapports);
    });
  });

  describe('createDeposit', () => {
    it('should create a deposit and update cashflow', async () => {
      const mockTontine = {
        id: 1,
        cashFlow: { id: 1, amount: 1000 },
        config: {},
        members: [{ id: 1, user: { username: 'testuser' } }],
      };

      const mockCashflow = { id: 1, amount: 1000, deposits: [] };
      const mockDeposit = {
        amount: 500,
        memberId: 1,
        reasons: 'Test deposit',
        currency: Currency.EUR,
        cashFlowId: 1,
        status: StatusDeposit.PENDING,
      };

      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);
      mockDataSource.getRepository.mockReturnValue({
        find: jest.fn().mockResolvedValue([]),
        findOne: jest.fn().mockResolvedValue(mockCashflow),
        save: jest.fn().mockImplementation((entity) => ({ ...entity, id: 1 })),
        remove: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      });
      const mockUser = {
        username: 'testuser',
        password: 'secret',
        roles: [Role.TONTINARD],
      } as User;

      const result = await service.createDeposit(
        1,
        mockDeposit,
        StatusDeposit.APPROVED,
        mockUser,
      );

      expect(result).toBeDefined();
      expect(mockDataSource.getRepository().save).toHaveBeenCalled();
    });

    it('should throw NotFoundException when tontine not found', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(null);

      await expect(
        service.createDeposit(
          1,
          {
            amount: 500,
            memberId: 1,
            reasons: 'Test',
            currency: Currency.EUR,
            cashFlowId: 1,
            status: StatusDeposit.PENDING,
          },
          StatusDeposit.PENDING,
          {
            username: 'testuser',
            password: 'secret',
            roles: [Role.TONTINARD],
          } as User,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateConfig', () => {
    it('should update tontine config', async () => {
      const mockTontine = {
        id: 1,
        config: { id: 1 },
      };

      const mockConfig = {
        id: 1,
        defaultLoanRate: 5,
      };

      const updateConfigDto: CreateConfigTontineDto = {
        defaultLoanRate: 10,
        defaultLoanDuration: 30,
        loopPeriod: 'MONTHLY',
        minLoanAmount: 1000,
        countPersonPerMovement: 1,
        movementType: 'CUMULATIVE',
        countMaxMember: 10,
        systemType: SystemType.PART,
        rateMaps: [],
      };

      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);
      mockDataSource.getRepository().findOne.mockResolvedValue(mockConfig);
      mockDataSource
        .getRepository()
        .save.mockImplementation((entity) => entity);

      const result = await service.updateConfig(1, updateConfigDto);

      expect(result).toBeDefined();
      expect(result.defaultLoanRate).toBe(updateConfigDto.defaultLoanRate);
    });
  });

  // ... autres tests existants ...

  /** Aucune ancienneté enregistrée : les parts suivent les versements. */
  const mockRepositoriesWithoutSeniority = (repository: unknown) =>
    mockDataSource.getRepository.mockImplementation((entity: unknown) =>
      [MemberSeniority, PotDistribution].includes(entity as never)
        ? { find: jest.fn().mockResolvedValue([]) }
        : repository,
    );

  describe('closeTontine', () => {
    let writeFile: jest.SpyInstance;
    const update = jest.fn();
    beforeEach(() => {
      update.mockResolvedValue({ affected: 1 });
      jest.spyOn(fs.promises, 'mkdir').mockResolvedValue(undefined);
      writeFile = jest.spyOn(fs.promises, 'writeFile').mockResolvedValue();
      mockMemberService.findByUsername.mockResolvedValue({
        id: 1,
        firstname: 'Alice',
        lastname: 'A',
      });
    });
    afterEach(() => jest.restoreAllMocks());

    const openTontine = () => ({
      id: 1,
      title: 'Amis',
      status: TontineStatus.ACTIVE,
      cashFlow: { id: 10, amount: 0, currency: 'EUR', dividendes: 0 },
      members: [{ id: 1, firstname: 'Alice', lastname: 'A' }],
    });
    const mockSave = () => {
      const save = jest.fn(async (entity) => entity);
      mockRepositoriesWithoutSeniority({
        find: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
        save,
        update,
      });
      return save;
    };

    it('range un rapport avec son PDF, et répond comme une tontine', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(openTontine());
      const save = mockSave();
      const result = await service.closeTontine(1, 'alice');
      const [[rapport]] = save.mock.calls;
      expect(rapport).toBeInstanceOf(RapportMeeting);
      expect(rapport).toMatchObject({
        title: 'Rapport de clôture',
        author: { id: 1 },
        createdAt: result.closedAt,
      });
      expect(rapport.attachmentFilename).toMatch(/^\d+-rapport-de-cloture.pdf$/);
      const pdf: Buffer = writeFile.mock.calls[0][1];
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(result).toMatchObject({ id: 1, status: TontineStatus.CLOSED });
    });

    it('clôture quand même si le PDF ne peut pas être enregistré', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(openTontine());
      const save = mockSave();
      writeFile.mockRejectedValue(new Error('ENOSPC'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      await service.closeTontine(1, 'alice');
      expect(save.mock.calls[0][0].attachmentFilename).toBeUndefined();
    });

    it('ne crée pas de second rapport si une autre demande a déjà clôturé', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(openTontine());
      const save = mockSave();
      update.mockResolvedValue({ affected: 0 });
      await expect(service.closeTontine(1, 'alice')).rejects.toMatchObject({
        response: { errorCode: ErrorCode.TONTINE_ALREADY_CLOSED },
      });
      expect(save).not.toHaveBeenCalled();
    });

    it('should close an active tontine and snapshot member shares', async () => {
      const mockTontine = {
        id: 1,
        status: TontineStatus.ACTIVE,
        closedAt: null,
        closureSnapshot: null,
        cashFlow: { id: 10, amount: 3000, currency: 'EUR', dividendes: 0 },
        members: [
          { id: 1, firstname: 'Alice', lastname: 'A' },
          { id: 2, firstname: 'Bob', lastname: 'B' },
        ],
      };

      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);
      mockRepositoriesWithoutSeniority({
        find: jest.fn().mockResolvedValue([
          {
            status: StatusDeposit.APPROVED,
            amount: 2000,
            creationDate: new Date('2026-01-05'),
            author: { id: 1 },
          },
          {
            status: StatusDeposit.APPROVED,
            amount: 1000,
            creationDate: new Date('2026-01-05'),
            author: { id: 2 },
          },
        ]),
        findOne: jest.fn(),
        save: jest.fn().mockImplementation((entity) => entity),
        update,
        remove: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      });

      const result = await service.closeTontine(1, 'alice');

      expect(result.tontine.status).toBe(TontineStatus.CLOSED);
      expect(result.closureSummary.remainingBalance).toBe(3000);
      expect(result.closureSummary.memberShares).toHaveLength(2);
      expect(result.closureSummary.memberShares[0].shareAmount).toBe(2000);
      expect(result.closureSummary.memberShares[1].shareAmount).toBe(1000);
    });

    it('should reject closing an already closed tontine', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 1,
        status: TontineStatus.CLOSED,
      });

      await expect(service.closeTontine(1, 'alice')).rejects.toMatchObject({
        response: { errorCode: ErrorCode.TONTINE_ALREADY_CLOSED },
      });
    });
  });

  describe('getClosureSummary', () => {
    it('should return closure summary for closed tontine', async () => {
      const closedAt = new Date('2026-01-01T00:00:00.000Z');
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 1,
        status: TontineStatus.CLOSED,
        closedAt,
        closureSnapshot: {
          remainingBalance: 500,
          currency: 'EUR',
          cashflowAmount: 500,
          dividendes: 0,
          memberShares: [],
        },
        members: [{ user: { username: 'member.one' } }],
      });

      const result = await service.getClosureSummary(1, 'member.one');

      expect(result.tontineId).toBe(1);
      expect(result.closedAt).toEqual(closedAt);
      expect(result.remainingBalance).toBe(500);
    });

    it('should reject summary for active tontine', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 1,
        status: TontineStatus.ACTIVE,
        members: [{ user: { username: 'member.one' } }],
      });

      await expect(
        service.getClosureSummary(1, 'member.one'),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.TONTINE_NOT_CLOSED },
      });
    });
  });

  describe('restartTontine', () => {
    it('should create a new active tontine with carry-over cash', async () => {
      const sourceTontine = {
        id: 1,
        title: 'Tontine A',
        legacy: 'legacy',
        status: TontineStatus.CLOSED,
        config: { id: 5 },
        cashFlow: { currency: 'EUR' },
        closureSnapshot: { remainingBalance: 1200 },
        members: [
          {
            id: 1,
            user: { username: 'alice.a' },
          },
        ],
      };

      mockQueryBuilder.getOne
        .mockResolvedValueOnce(sourceTontine)
        .mockResolvedValueOnce({
          id: 99,
          title: 'Tontine A (suite)',
          status: TontineStatus.ACTIVE,
          parentTontineId: 1,
          members: sourceTontine.members,
        });

      const managerSave = jest
        .fn()
        .mockImplementation((entity) => ({ ...entity, id: entity instanceof Object ? 99 : 99 }));
      const memberRoleRepo = {
        find: jest.fn().mockResolvedValue([
          { user: { username: 'alice.a' }, role: Role.PRESIDENT },
        ]),
        save: jest.fn().mockImplementation((entity) => entity),
      };

      mockDataSource.createQueryRunner.mockReturnValue({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          save: managerSave,
          getRepository: jest.fn().mockReturnValue(memberRoleRepo),
        },
      });

      mockDataSource.getRepository.mockReturnValue({
        find: jest.fn().mockResolvedValue([]),
        findOne: jest.fn().mockResolvedValue({
          id: 5,
          defaultLoanRate: 5,
          defaultLoanDuration: 30,
          loopPeriod: 'MONTHLY',
          minLoanAmount: 100,
          countPersonPerMovement: 1,
          movementType: 'ROTATIVE',
          countMaxMember: 12,
          systemType: SystemType.PART,
          rateMaps: [],
        }),
        save: jest.fn(),
        remove: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      });

      const result = await service.restartTontine(1, { carryOverCash: true });

      expect(result.status).toBe(TontineStatus.ACTIVE);
      expect(result.parentTontineId).toBe(1);
      expect(managerSave).toHaveBeenCalled();
    });

    it('should reject restart for active tontine', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 1,
        status: TontineStatus.ACTIVE,
      });

      await expect(service.restartTontine(1, {})).rejects.toMatchObject({
        response: { errorCode: ErrorCode.TONTINE_NOT_CLOSED },
      });
    });
  });

  describe('getMembersContributions', () => {
    const mockTontine = {
      id: 1,
      status: TontineStatus.ACTIVE,
      cashFlow: { id: 10, amount: 3000 },
      members: [
        {
          id: 1,
          firstname: 'Alice',
          lastname: 'A',
          user: { username: 'alice.a' },
        },
        {
          id: 2,
          firstname: 'Bob',
          lastname: 'B',
          user: { username: 'bob.b' },
        },
        {
          id: 3,
          firstname: 'Charlie',
          lastname: 'C',
          user: { username: 'charlie.c' },
        },
      ],
    };

    it('should return contributions and shares for all members', async () => {
      const lastDepositDate = new Date('2026-03-01T12:00:00.000Z');

      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);
      mockRepositoriesWithoutSeniority({
        find: jest.fn().mockResolvedValue([
          {
            status: StatusDeposit.APPROVED,
            amount: 2000,
            creationDate: new Date('2026-01-01T00:00:00.000Z'),
            author: { id: 1, user: { username: 'alice.a' } },
          },
          {
            status: StatusDeposit.APPROVED,
            amount: 1000,
            creationDate: lastDepositDate,
            author: { id: 2, user: { username: 'bob.b' } },
          },
          {
            status: StatusDeposit.PENDING,
            amount: 500,
            creationDate: new Date('2026-02-01T00:00:00.000Z'),
            author: { id: 2, user: { username: 'bob.b' } },
          },
          {
            status: StatusDeposit.REJECTED,
            amount: 200,
            creationDate: new Date('2026-02-15T00:00:00.000Z'),
            author: { id: 1, user: { username: 'alice.a' } },
          },
        ]),
        findOne: jest.fn(),
        save: jest.fn(),
        remove: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      });

      const result = await service.getMembersContributions(1, 'alice.a');

      expect(result).toHaveLength(3);

      expect(result[0]).toMatchObject({
        memberId: 1,
        firstname: 'Alice',
        lastname: 'A',
        username: 'alice.a',
        totalApproved: 2000,
        totalPending: 0,
        totalRejected: 200,
        depositCount: 2,
        shareAmount: 2000,
        sharePercent: 66.67,
      });
      expect(result[0].lastDeposit).toBe('2026-02-15T00:00:00.000Z');

      expect(result[1]).toMatchObject({
        memberId: 2,
        totalApproved: 1000,
        totalPending: 500,
        totalRejected: 0,
        depositCount: 2,
        shareAmount: 1000,
        sharePercent: 33.33,
      });
      expect(result[1].lastDeposit).toBe(lastDepositDate.toISOString());

      expect(result[2]).toMatchObject({
        memberId: 3,
        firstname: 'Charlie',
        totalApproved: 0,
        totalPending: 0,
        totalRejected: 0,
        depositCount: 0,
        lastDeposit: null,
        shareAmount: 0,
        sharePercent: 0,
      });
    });

    it('should split equally when no approved deposits', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);
      mockRepositoriesWithoutSeniority({
        find: jest.fn().mockResolvedValue([
          {
            status: StatusDeposit.PENDING,
            amount: 500,
            creationDate: new Date('2026-02-01T00:00:00.000Z'),
            author: { id: 1, user: { username: 'alice.a' } },
          },
        ]),
        findOne: jest.fn(),
        save: jest.fn(),
        remove: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      });

      const result = await service.getMembersContributions(1, 'alice.a');

      expect(result).toHaveLength(3);
      result.forEach((member) => {
        expect(member.shareAmount).toBe(1000);
        expect(member.sharePercent).toBeCloseTo(33.33, 2);
      });
    });

    it('should work on closed tontine', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        ...mockTontine,
        status: TontineStatus.CLOSED,
      });
      mockRepositoriesWithoutSeniority({
        find: jest.fn().mockResolvedValue([]),
        findOne: jest.fn(),
        save: jest.fn(),
        remove: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      });

      const result = await service.getMembersContributions(1, 'alice.a');

      expect(result).toHaveLength(3);
      expect(result[0].shareAmount).toBe(1000);
    });

    it('should reject non-member', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);

      await expect(
        service.getMembersContributions(1, 'unknown.user'),
      ).rejects.toThrow('Vous n\'êtes pas membre de cette tontine.');
    });
  });

  describe('getDeposits', () => {
    const mockTontine = {
      id: 1,
      cashFlow: { id: 10 },
      members: [{ user: { username: 'alice.a' } }],
    };

    const mockDeposits = [
      {
        id: 1,
        amount: 100,
        status: StatusDeposit.APPROVED,
        creationDate: new Date('2026-03-01T12:00:00.000Z'),
        reasons: 'Cotisation Mars 2026',
        author: {
          id: 1,
          firstname: 'Alice',
          lastname: 'A',
          user: { username: 'alice.a' },
        },
      },
      {
        id: 2,
        amount: 50,
        status: StatusDeposit.PENDING,
        creationDate: new Date('2026-02-01T12:00:00.000Z'),
        reasons: 'Fond Février 2026',
        author: {
          id: 2,
          firstname: 'Jean',
          lastname: 'Dupont',
          user: { username: 'jean.d' },
        },
      },
    ];

    beforeEach(() => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([mockDeposits, 42]);
      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);
      mockRepositoriesWithoutSeniority({
        // Versements validés, pour le total du fonds.
        find: jest.fn().mockResolvedValue([
          mockDeposits[0],
          { id: 3, amount: 110, reasons: 'VERSEMENT', fundAmount: 10 },
          { id: 4, amount: 20, reasons: 'Fond Janvier 2026' },
        ]),
        findOne: jest.fn(),
        save: jest.fn(),
        remove: jest.fn(),
        delete: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
      });
    });

    it('should return paginated deposits with defaults', async () => {
      const result = await service.getDeposits(1, 'alice.a');

      expect(result).toEqual({
        items: mockDeposits,
        total: 42,
        page: 1,
        limit: 20,
        hasMore: true,
        fundTotal: 30,
      });
      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        'deposit.cashFlowId = :cashFlowId',
        { cashFlowId: 10 },
      );
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith(
        'deposit.creationDate',
        'DESC',
      );
      expect(mockQueryBuilder.addOrderBy).toHaveBeenCalledWith(
        'deposit.id',
        'DESC',
      );
      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(0);
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(20);
    });

    it('should apply page, limit and compute hasMore=false on last page', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[mockDeposits[0]], 21]);

      const result = await service.getDeposits(2, 'alice.a', {
        page: 2,
        limit: 20,
      });

      expect(result).toEqual({
        items: [mockDeposits[0]],
        total: 21,
        page: 2,
        limit: 20,
        hasMore: false,
        fundTotal: 30,
      });
      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(20);
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(20);
    });

    it('should cap limit to 100', async () => {
      await service.getDeposits(1, 'alice.a', { limit: 500 });

      expect(mockQueryBuilder.take).toHaveBeenCalledWith(100);
    });

    it('should filter by status VALIDATED (APPROVED in DB)', async () => {
      await service.getDeposits(1, 'alice.a', { status: 'VALIDATED' });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'deposit.status = :status',
        { status: StatusDeposit.APPROVED },
      );
    });

    it('should filter by type FOND via reasons prefix', async () => {
      await service.getDeposits(1, 'alice.a', { type: DepositType.FOND });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'LOWER(deposit.reasons) LIKE :fondPrefix',
        { fondPrefix: 'fond%' },
      );
    });

    it('should filter by type COTISATION excluding fond reasons', async () => {
      await service.getDeposits(1, 'alice.a', { type: DepositType.COTISATION });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        '(deposit.reasons IS NULL OR LOWER(deposit.reasons) NOT LIKE :fondPrefix)',
        { fondPrefix: 'fond%' },
      );
    });

    it('should filter by author firstname/lastname search', async () => {
      await service.getDeposits(1, 'alice.a', { search: 'jean' });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        '(LOWER(author.firstname) LIKE :search OR LOWER(author.lastname) LIKE :search)',
        { search: '%jean%' },
      );
    });

    it('should reject non-member', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(mockTontine);

      await expect(service.getDeposits(1, 'unknown.user')).rejects.toThrow(
        "Vous n'êtes pas membre de cette tontine.",
      );
    });
  });

  describe('assertTontineWritable', () => {
    it('should block writes on closed tontine', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 1,
        status: TontineStatus.CLOSED,
      });

      await expect(service.assertTontineWritable(1)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.TONTINE_CLOSED },
      });
    });
  });
});
