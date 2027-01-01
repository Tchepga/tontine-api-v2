import { ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { User } from 'src/authentification/entities/user.entity';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import { CreateDepositDto } from './dto/create-deposit.dto';
import { CreateConfigTontineDto } from './dto/create-tontine.dto';
import { CashFlow } from './entities/cashflow.entity';
import { ConfigTontine } from './entities/config-tontine.entity';
import { Deposit } from './entities/deposit.entity';
import { PotDistribution } from './entities/pot-distribution.entity';
import { StatusDeposit } from './enum/status-deposit';
import { TontineStatus } from './enum/tontine-status';
import { TontineService } from './tontine.service';
import { periodKey } from './utilities/fund.helper';

/** Awa (1) a deux parts, Clea (2) en a une, Sam (3) aucune. */
describe('Fonds configurable', () => {
  const user = { username: 'awa' } as User;
  let config: ConfigTontine;
  let deposits: Deposit[];
  let cashFlow: CashFlow;
  let service: TontineService;

  beforeEach(() => {
    deposits = [];
    cashFlow = { id: 9, amount: 0, openingBalance: 0 } as CashFlow;
    config = {
      id: 4,
      loopPeriod: 'MONTHLY',
      contributionPerShare: 100,
      fundEnabled: true,
      fundPerShare: 10,
      partOrders: [1, 1, 2].map((memberId) => ({ memberId })),
    } as ConfigTontine;
    const repositories = new Map<unknown, object>([
      [
        Deposit,
        {
          find: async ({ where }) =>
            deposits.filter(
              (d) =>
                (!where.author || d.author.id === where.author.id) &&
                (!where.status || d.status === where.status),
            ),
          findOne: async ({ where }) => deposits.find((d) => d.id === where.id),
          save: async (deposit: Deposit) => {
            if (!deposit.id) {
              deposit.id = deposits.length + 1;
              deposits.push(deposit);
            }
            return deposit;
          },
          remove: async (deposit: Deposit) => {
            deposits = deposits.filter((d) => d !== deposit);
          },
        },
      ],
      [PotDistribution, { find: async () => [] }],
      [CashFlow, { findOne: async () => cashFlow, save: async (c) => c }],
      [ConfigTontine, { findOne: async () => config, save: async (c) => c }],
    ]);
    const dataSource = {
      transaction: async (run) => run(dataSource),
      getRepository: (entity) => repositories.get(entity),
    };
    service = new TontineService(
      dataSource as unknown as DataSource,
      { findByUsername: async () => ({ id: 1 }) } as unknown as MemberService,
      { create: jest.fn() } as unknown as NotificationService,
    );
    jest.spyOn(service, 'findOne').mockImplementation(
      async () =>
        ({
          id: 1,
          status: TontineStatus.ACTIVE,
          cashFlow,
          config,
          members: [
            { id: 1, user: { username: 'awa' } },
            { id: 2, user: { username: 'clea' } },
            { id: 3, user: { username: 'sam' } },
          ],
        }) as never,
    );
  });

  const pay = (
    amount: number,
    {
      memberId = 2,
      reasons = 'VERSEMENT',
      date = '2026-12-05T00:00:00.000Z',
      status = StatusDeposit.APPROVED,
    } = {},
  ) =>
    service.createDeposit(
      1,
      { amount, memberId, reasons, creationDate: date } as CreateDepositDto,
      status,
      user,
    );
  const edit = (deposit: Deposit, changes: Partial<CreateDepositDto>) =>
    service.updateDeposit(1, deposit.id, changes as CreateDepositDto, user, true);

  const setStatus = (deposit: Deposit, status: StatusDeposit) =>
    service.updateDepositStatus(1, deposit.id, status, user);
  const withheld = () => deposits.map((deposit) => deposit.fundAmount);

  it('retient le fonds, compris dans le montant versé et dans le solde', async () => {
    const deposit = await pay(110);
    expect(deposit).toMatchObject({ amount: 110, fundAmount: 10, fundDue: 10 });
    expect(cashFlow.amount).toBe(110);
  });

  it('compte une part de fonds par part du membre', async () => {
    expect((await pay(220, { memberId: 1 })).fundAmount).toBe(20);
    expect((await pay(50, { memberId: 3 })).fundAmount).toBe(0);
  });

  it('compte une part par membre sans ordre de passage', async () => {
    config.partOrders = [];
    expect((await pay(110, { memberId: 3 })).fundAmount).toBe(10);
  });

  it('ne retient rien quand le fonds est désactivé', async () => {
    config.fundEnabled = false;
    expect((await pay(110)).fundAmount).toBe(0);
  });

  it('ne retient le fonds qu’une fois par période', async () => {
    expect((await pay(6)).fundAmount).toBe(6);
    expect((await pay(50)).fundAmount).toBe(4);
    expect((await pay(54)).fundAmount).toBe(0);
    expect(
      (await pay(110, { date: '2027-01-05T00:00:00.000Z' })).fundAmount,
    ).toBe(10);
    expect((await pay(220, { memberId: 1 })).fundAmount).toBe(20);
  });

  it('garde les centimes', async () => {
    config.fundPerShare = 0.3;
    expect((await pay(0.1)).fundAmount).toBe(0.1);
    expect((await pay(100)).fundAmount).toBe(0.2);
  });

  it.each(['SANCTION', 'REMBOURSEMENT', 'Report solde 2025', 'AUTRE'])(
    'ne retient rien sur « %s »',
    async (reasons) => {
      expect((await pay(50, { reasons })).fundAmount).toBe(0);
    },
  );

  it('tient compte d’un fonds versé à part (bénéficiaire, ancienne app)', async () => {
    await pay(10, { reasons: 'FOND' });
    expect((await pay(100)).fundAmount).toBe(0);
    const { fundTotal } = {
      fundTotal: await service['fundTotalOf'](cashFlow.id),
    };
    expect(fundTotal).toBe(10);
  });

  it('fige le passé quand le réglage change', async () => {
    const deposit = await pay(110);
    config.fundPerShare = 25;
    await edit(deposit, { amount: 120 });
    expect(deposit.fundAmount).toBe(10);
  });

  it('n’ajoute jamais de fonds à un versement d’avant l’activation', async () => {
    config.fundEnabled = false;
    const deposit = await pay(100);
    config.fundEnabled = true;
    await edit(deposit, { amount: 110 });
    expect(deposit.fundAmount).toBe(0);
  });

  it('suit la modification du montant et du motif', async () => {
    const deposit = await pay(5);
    await edit(deposit, { amount: 110 });
    expect(deposit.fundAmount).toBe(10);
    await edit(deposit, { reasons: 'SANCTION' });
    expect(deposit.fundAmount).toBe(0);
    await edit(deposit, { reasons: 'VERSEMENT' });
    expect(deposit.fundAmount).toBe(10);
  });

  it('un rejet libère le fonds, sans double retenue après rétablissement', async () => {
    const first = await pay(110);
    await service.updateDepositStatus(1, first.id, StatusDeposit.REJECTED, user);
    expect((await pay(110)).fundAmount).toBe(10);
    expect(first.fundAmount).toBe(0);
    await service.updateDepositStatus(1, first.id, StatusDeposit.APPROVED, user);
    expect(withheld()).toEqual([10, 0]);
    expect(await service['fundTotalOf'](cashFlow.id)).toBe(10);
  });

  it('une suppression libère le fonds', async () => {
    const first = await pay(110);
    await service.removeDeposit(1, first.id, user);
    expect((await pay(110)).fundAmount).toBe(10);
  });

  describe('versement déclaré deux fois', () => {
    const { APPROVED, PENDING, REJECTED } = StatusDeposit;
    let first: Deposit;
    let second: Deposit;

    beforeEach(async () => {
      first = await pay(110, { status: PENDING });
      second = await pay(110, { status: PENDING });
      expect(withheld()).toEqual([10, 0]);
    });

    const expectFundOn = async (deposit: Deposit) => {
      expect(deposit.fundAmount).toBe(10);
      expect(await service['fundTotalOf'](cashFlow.id)).toBe(10);
      expect(cashFlow.amount).toBe(110);
    };

    it('le rejet du premier passe le fonds au second', async () => {
      await setStatus(first, REJECTED);
      await setStatus(second, APPROVED);
      await expectFundOn(second);
    });

    it('même résultat dans l’ordre inverse', async () => {
      await setStatus(second, APPROVED);
      await setStatus(first, REJECTED);
      await expectFundOn(second);
      expect(first.fundAmount).toBe(0);
    });

    it('le versement validé porte le fonds, même si l’autre attend', async () => {
      await setStatus(second, APPROVED);
      await expectFundOn(second);
      expect(first.fundAmount).toBe(0);
    });

    it('la suppression du premier passe le fonds au second', async () => {
      await service.removeDeposit(1, first.id, user);
      await setStatus(second, APPROVED);
      await expectFundOn(second);
    });

    it('le rejet du second ne change rien au premier', async () => {
      await setStatus(second, REJECTED);
      await setStatus(first, APPROVED);
      await expectFundOn(first);
    });

    it('suit la baisse du montant et le changement de motif', async () => {
      await edit(first, { amount: 4 });
      expect(withheld()).toEqual([4, 6]);
      await edit(first, { reasons: 'SANCTION' });
      expect(withheld()).toEqual([0, 10]);
    });

    it('répartit l’ancienne et la nouvelle période', async () => {
      const january = await pay(110, { date: '2027-01-05T00:00:00.000Z' });
      await edit(first, { creationDate: '2027-01-20T00:00:00.000Z' } as never);
      expect(second.fundAmount).toBe(10);
      // Janvier : le versement validé garde le fonds.
      expect(january.fundAmount).toBe(10);
      expect(first.fundAmount).toBe(0);
    });

    it('tient compte d’un ancien fonds versé à part', async () => {
      const fund = await pay(6, { reasons: 'Fond Décembre' });
      expect(withheld()).toEqual([4, 0, 0]);
      await setStatus(first, REJECTED);
      expect(withheld()).toEqual([0, 4, 0]);
      await setStatus(fund, REJECTED);
      expect(withheld()).toEqual([0, 10, 0]);
    });

    it('ne touche ni aux autres membres ni aux versements antérieurs', async () => {
      const other = await pay(220, { memberId: 1 });
      config.fundEnabled = false;
      const old = await pay(100);
      config.fundEnabled = true;
      await setStatus(first, REJECTED);
      expect(other.fundAmount).toBe(20);
      expect(old).toMatchObject({ amount: 100, fundDue: 0, fundAmount: 0 });
    });

    it('ne dépasse jamais le plus grand dû figé', async () => {
      config.fundPerShare = 25;
      await pay(110, { status: PENDING });
      expect(withheld()).toEqual([10, 0, 15]);
      await setStatus(first, REJECTED);
      expect(withheld()).toEqual([0, 10, 15]);
    });
  });

  it('refuse un fonds activé sans montant', async () => {
    config.fundPerShare = null;
    config.fundEnabled = false;
    await expect(
      service.updateConfig(1, {
        fundEnabled: true,
      } as CreateConfigTontineDto),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('une ancienne application ne change pas le réglage', async () => {
    await service.updateConfig(1, { countMaxMember: 12 } as never);
    expect(config).toMatchObject({
      contributionPerShare: 100,
      fundEnabled: true,
      fundPerShare: 10,
    });
  });

  it('sépare les périodes', () => {
    const date = (day: string) => new Date(`2026-12-${day}T23:30:00.000Z`);
    expect(periodKey(date('31'), 'MONTHLY')).toBe('2026-12');
    // Lundi 21 au dimanche 27 décembre 2026.
    expect(periodKey(date('27'), 'WEEKLY')).toBe('2026-12-21');
    expect(periodKey(date('28'), 'WEEKLY')).toBe('2026-12-28');
    expect(periodKey(date('28'), 'DAILY')).toBe('2026-12-28');
  });

  describe('réglages reçus', () => {
    const parse = (body: object) =>
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }).transform(
        {
          defaultLoanRate: 2,
          defaultLoanDuration: 30,
          loopPeriod: 'MONTHLY',
          countPersonPerMovement: 1,
          movementType: 'ROTATIVE',
          countMaxMember: 12,
          systemType: 'PART',
          ...body,
        },
        { type: 'body', metatype: CreateConfigTontineDto },
      );

    it('accepte les centimes et l’absence de réglage', async () => {
      await expect(
        parse({
          contributionPerShare: 99.5,
          fundEnabled: true,
          fundPerShare: 10.25,
        }),
      ).resolves.toMatchObject({ fundPerShare: 10.25 });
      await expect(parse({})).resolves.toBeDefined();
    });

    it.each([
      { fundPerShare: 0 },
      { fundPerShare: -1 },
      { fundPerShare: 1.234 },
      { contributionPerShare: -5 },
      { fundEnabled: 'oui' },
    ])('refuse %j', async (body) => {
      await expect(parse(body)).rejects.toMatchObject({ status: 400 });
    });
  });
});
