import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { User } from 'src/authentification/entities/user.entity';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import { CreateDepositDto } from './dto/create-deposit.dto';
import { CashFlow } from './entities/cashflow.entity';
import { ConfigTontine } from './entities/config-tontine.entity';
import { Deposit } from './entities/deposit.entity';
import { Tontine } from './entities/tontine.entity';
import { PotDistribution } from './entities/pot-distribution.entity';
import { StatusDeposit } from './enum/status-deposit';
import { TontineStatus } from './enum/tontine-status';
import { TontineService } from './tontine.service';

describe('Solde reporté après redémarrage', () => {
  const alice = { username: 'alice.a' } as User;
  const member = { id: 5, user: { username: 'alice.a' } };
  const body = { amount: 100, memberId: 5, currency: 'EUR' };

  let deposits: Deposit[];
  let cashflow: CashFlow;
  let service: TontineService;

  const restart = async (carryOverCash?: boolean) => {
    await service.restartTontine(1, { carryOverCash });
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 2,
      status: TontineStatus.ACTIVE,
      cashFlow: cashflow,
      config: {},
      members: [member],
    } as never);
  };

  const addDeposit = (status: StatusDeposit) =>
    service.createDeposit(2, { ...body } as CreateDepositDto, status, alice);

  beforeEach(() => {
    deposits = [];
    cashflow = undefined;
    const roleRepository = { find: async () => [], save: async (r) => r };
    const repositories = new Map<unknown, unknown>([
      [
        Deposit,
        {
          find: async () => [...deposits],
          findOne: async ({ where }) => deposits.find((d) => d.id === where.id),
          save: async (deposit) => {
            if (!deposit.id) {
              deposit.id = deposits.length + 1;
              deposits.push(deposit);
            }
            return deposit;
          },
          update: async (id: number) => {
            deposits = deposits.filter((d) => d.id !== id);
          },
        },
      ],
      [PotDistribution, { find: async () => [] }],
      [CashFlow, { findOne: async () => cashflow, save: async (c) => c }],
      [ConfigTontine, { findOne: async () => ({ id: 3, rateMaps: [] }) }],
    ]);
    const dataSource = {
      transaction: async (run) => run(dataSource),
      getRepository: (entity) =>
        repositories.get(entity) ?? { findOne: async () => member },
      createQueryRunner: () => ({
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          getRepository: () => roleRepository,
          save: async (entity) => {
            if (entity instanceof CashFlow) {
              cashflow = entity;
            }
            return Object.assign(entity, { id: 2 });
          },
        },
      }),
    };
    service = new TontineService(
      dataSource as unknown as DataSource,
      {
        findOne: async () => member,
        findByUsername: async () => member,
      } as unknown as MemberService,
      { create: jest.fn() } as unknown as NotificationService,
    );
    jest
      .spyOn(service as any, 'assertUniqueTitleForMembers')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service, 'findOneWithScopedRoles')
      .mockResolvedValue({} as Tontine);
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      title: 'Les Amis',
      status: TontineStatus.CLOSED,
      config: { id: 3 },
      cashFlow: { id: 1, amount: 1200, currency: 'EUR' },
      closureSnapshot: { remainingBalance: 1200 },
      members: [member],
    } as never);
  });

  it('reporte le solde de clôture', async () => {
    await restart();
    expect(cashflow.amount).toBe(1200);
  });

  it('ajoute le premier versement validé au solde reporté', async () => {
    await restart();
    await addDeposit(StatusDeposit.APPROVED);
    expect(cashflow.amount).toBe(1300);
  });

  it('garde le solde reporté quand un versement en attente est validé', async () => {
    await restart();
    await addDeposit(StatusDeposit.PENDING);
    expect(cashflow.amount).toBe(1200);
    await service.updateDepositStatus(2, 1, StatusDeposit.APPROVED, alice);
    expect(cashflow.amount).toBe(1300);
  });

  it('garde le solde reporté après un rejet', async () => {
    await restart();
    await addDeposit(StatusDeposit.APPROVED);
    await service.updateDepositStatus(2, 1, StatusDeposit.REJECTED, alice);
    expect(cashflow.amount).toBe(1200);
  });

  it('garde le solde reporté après une suppression', async () => {
    await restart();
    await addDeposit(StatusDeposit.APPROVED);
    await addDeposit(StatusDeposit.APPROVED);
    await service.removeDeposit(2, 1, alice);
    expect(cashflow.amount).toBe(1300);
    await service.removeDeposit(2, 2, alice);
    expect(cashflow.amount).toBe(1200);
  });

  it('repart de zéro si le report est refusé', async () => {
    await restart(false);
    await addDeposit(StatusDeposit.APPROVED);
    expect(cashflow.amount).toBe(100);
  });
});
