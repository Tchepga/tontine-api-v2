import { DataSource } from 'typeorm';
import { User } from 'src/authentification/entities/user.entity';
import dataSourceFile from 'src/database/data-source';
import { TontineFund1798408800000 } from 'src/database/migrations/1798408800000-TontineFund';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import { CreateDepositDto } from 'src/tontine/dto/create-deposit.dto';
import { StatusDeposit } from 'src/tontine/enum/status-deposit';
import { TontineService } from 'src/tontine/tontine.service';

/**
 * Vraie base MySQL, vide et temporaire. Le nom `tontine_ci` est imposé pour ne
 * jamais viser la base d'un développeur ou de production.
 */
const DATABASE = 'tontine_ci';

describe('Fonds sur MySQL', () => {
  const user = { username: 'awa' } as User;
  let db: DataSource;
  let service: TontineService;

  // Copie anonyme du cas réel : soldes de « Les Amicales 2026 ».
  const BALANCE = 3475.24;
  const OPENING = -14640;

  const rows = (sql: string) => db.query(sql);
  const oldColumns = () =>
    rows(
      'SELECT id, amount, currency, status, creationDate, reasons, authorId, cashFlowId FROM deposit ORDER BY id',
    );
  const cash = async () =>
    (await rows('SELECT amount, openingBalance FROM cash_flow'))[0];

  beforeAll(async () => {
    db = new DataSource({
      ...dataSourceFile.options,
      host: '127.0.0.1',
      port: Number(process.env.TEST_MYSQL_PORT),
      username: 'root',
      password: '',
      database: DATABASE,
      timezone: 'Z',
    } as never);
    await db.initialize();
    const [{ tables }] = await rows(
      `SELECT COUNT(*) AS \`tables\` FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`,
    );
    if (Number(tables) > 0) throw new Error('La base de test doit être vide.');

    // Base d'aujourd'hui, avant la nouvelle migration.
    await db.runMigrations();
    await db.undoLastMigration();

    await rows(
      "INSERT INTO user (username, password, roles) VALUES ('awa', 'x', 'TONTINARD'), ('clea', 'x', 'TONTINARD')",
    );
    await rows(
      "INSERT INTO member (id, firstname, lastname, phone, country, userUsername) VALUES (1,'Awa','A','0','FR','awa'), (2,'Clea','C','0','FR','clea')",
    );
    await rows('INSERT INTO config_tontine (id) VALUES (1)');
    await rows(
      `INSERT INTO cash_flow (id, amount, openingBalance, currency, dividendes) VALUES (1, ${BALANCE}, ${OPENING}, 'EUR', 0)`,
    );
    await rows(
      "INSERT INTO tontine (id, title, configId, cashFlowId, isSelected, status) VALUES (1, 'Amicales', 1, 1, 0, 'ACTIVE')",
    );
    await rows(
      'INSERT INTO tontine_members_member (tontineId, memberId) VALUES (1,1), (1,2)',
    );
    await rows(
      "INSERT INTO part_order (memberId, `order`, configId, period) VALUES (1,1,1,'2026-12-05'), (1,2,1,'2027-01-05'), (2,3,1,'2027-02-05')",
    );
    // Total validé : 18 115,24 €, dont 30 € d'anciens versements « Fond ».
    await rows(`INSERT INTO deposit (amount, currency, status, creationDate, reasons, authorId, cashFlowId) VALUES
      (17985.24, 'EUR', 'VALIDATED', '2026-01-05', 'Cotisation Janvier 2026', 1, 1),
      (100, 'EUR', 'VALIDATED', '2026-02-05', NULL, 2, 1),
      (20, 'EUR', 'VALIDATED', '2026-02-05', 'Fond Février 2026', 1, 1),
      (10, 'EUR', 'VALIDATED', '2026-02-05', 'FOND', 2, 1),
      (500, 'EUR', 'REJECTED', '2026-02-05', 'VERSEMENT', 2, 1)`);

    service = new TontineService(
      db,
      { findByUsername: async () => ({ id: 1 }) } as unknown as MemberService,
      { create: jest.fn() } as unknown as NotificationService,
    );
  }, 60000);

  afterAll(() => db?.destroy());

  it('la migration ne change ni solde ni versement, même relancée', async () => {
    const before = [await cash(), await oldColumns()];
    await db.runMigrations();
    expect([await cash(), await oldColumns()]).toEqual(before);

    const runner = db.createQueryRunner();
    await new TontineFund1798408800000().up(runner);
    await runner.release();
    expect([await cash(), await oldColumns()]).toEqual(before);

    const added = await rows('SELECT fundDue, fundAmount FROM deposit');
    expect(added.every((d) => d.fundDue === 0 && d.fundAmount === 0)).toBe(true);
    const [config] = await rows(
      'SELECT contributionPerShare, fundEnabled, fundPerShare FROM config_tontine',
    );
    expect(config).toEqual({
      contributionPerShare: null,
      fundEnabled: 0,
      fundPerShare: null,
    });
  });

  it("une insertion de l'ancienne API fonctionne encore", async () => {
    await rows(
      "INSERT INTO deposit (amount, currency, status, reasons, authorId, cashFlowId) VALUES (1, 'EUR', 'PENDING', 'VERSEMENT', 2, 1)",
    );
    await rows('DELETE FROM deposit ORDER BY id DESC LIMIT 1');
  });

  it('activer le fonds et recalculer laissent le solde à 3475,24', async () => {
    await service.updateConfig(1, {
      contributionPerShare: 100,
      fundEnabled: true,
      fundPerShare: 10,
    } as never);
    await service['recalculateCashflow'](1);
    expect(await cash()).toEqual({ amount: BALANCE, openingBalance: OPENING });
    expect((await service.getDeposits(1, 'awa')).fundTotal).toBe(30);
  });

  it('retient le fonds par part et une seule fois', async () => {
    const pay = (amount: number, memberId: number, reasons = 'VERSEMENT') =>
      service.createDeposit(
        1,
        {
          amount,
          memberId,
          reasons,
          currency: 'EUR',
          creationDate: '2026-12-31T23:30:00.000Z',
        } as CreateDepositDto,
        StatusDeposit.APPROVED,
        user,
      );
    const first = await pay(120, 1);
    const second = await pay(100, 1);
    await pay(10, 2, 'FOND');
    const third = await pay(100, 2);
    const saved = await rows(
      `SELECT fundAmount FROM deposit WHERE id IN (${first.id},${second.id},${third.id}) ORDER BY id`,
    );
    expect(saved.map((d) => d.fundAmount)).toEqual([20, 0, 0]);
    expect((await cash()).amount).toBe(3805.24);
    expect((await service.getDeposits(1, 'awa')).fundTotal).toBe(60);
  });

  it('se retire sans toucher aux montants', async () => {
    const before = [await cash(), await oldColumns()];
    await db.undoLastMigration();
    expect([await cash(), await oldColumns()]).toEqual(before);
  });
});
