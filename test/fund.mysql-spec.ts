import { DataSource } from 'typeorm';
import { User } from 'src/authentification/entities/user.entity';
import dataSourceFile from 'src/database/data-source';
import { TontineFund1798408800000 } from 'src/database/migrations/1798408800000-TontineFund';
import { RepairPotDistribution1798826400000 } from 'src/database/migrations/1798826400000-RepairPotDistribution';
import { MemberReport1798830000000 } from 'src/database/migrations/1798830000000-MemberReport';
import { MemberReportSafeguards1798851600000 } from 'src/database/migrations/1798851600000-MemberReportSafeguards';
import { SavingsChallenge1798844400000 } from 'src/database/migrations/1798844400000-SavingsChallenge';
import { MailService } from 'src/mail/mail.service';
import { EventService } from 'src/event/event.service';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import { CreateDepositDto } from 'src/tontine/dto/create-deposit.dto';
import {
  MemberReportService,
  WARNING_CHECKS_PER_DAY,
} from 'src/tontine/member-report.service';
import { ReportReason } from 'src/tontine/enum/report-reason';
import { StatusDeposit } from 'src/tontine/enum/status-deposit';
import { Tontine } from 'src/tontine/entities/tontine.entity';
import { SavingsChallengeService } from 'src/tontine/savings-challenge.service';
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
  /** Annule les migrations jusqu'à celle-ci comprise, quel que soit leur nombre. */
  const undoThrough = async (timestamp: number) => {
    const last = async () =>
      Number((await rows('SELECT MAX(timestamp) AS t FROM migrations'))[0].t);
    while ((await last()) >= timestamp) await db.undoLastMigration();
  };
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

    // Base d'avant le fonds, la remise du pot et la désactivation.
    await db.runMigrations();
    await undoThrough(1798408800000);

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

    // Comme en production : table laissée par une première version.
    await rows(`CREATE TABLE pot_distribution (
      id int NOT NULL AUTO_INCREMENT PRIMARY KEY, amount int NOT NULL,
      currency varchar(255) NOT NULL, period datetime NOT NULL,
      distributedAt datetime NOT NULL, notes varchar(255) NULL,
      tontineId int NOT NULL, recipientId int NULL,
      CONSTRAINT FK_ancienne FOREIGN KEY (recipientId) REFERENCES member (id))`);
    await rows(
      "INSERT INTO pot_distribution (amount, currency, period, distributedAt, tontineId, recipientId) VALUES (1200, 'EUR', '2026-04-05', '2026-04-05', 1, 1)",
    );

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
    expect(added.every((d) => d.fundDue === 0 && d.fundAmount === 0)).toBe(
      true,
    );
    const [config] = await rows(
      'SELECT contributionPerShare, fundEnabled, fundPerShare FROM config_tontine',
    );
    expect(config).toEqual({
      contributionPerShare: null,
      fundEnabled: 0,
      fundPerShare: null,
    });
    const [{ config: loaded }] = await db
      .getRepository(Tontine)
      .find({ relations: ['config'] });
    expect(loaded).toMatchObject({
      reminderMissingDepositsEnabled: true,
      reminderDaysBefore: 3,
      potDistributionEnabled: false,
      savingsChallengeEnabled: false,
    });
  });

  it('répare la table des pots sans perdre son ancien contenu', async () => {
    expect(await rows('SELECT amount FROM pot_distribution_ancien')).toEqual([
      { amount: 1200 },
    ]);
    expect(await service.getDistributions(1, 'awa')).toEqual([]);

    // Relancée sur une table correcte, elle ne fait rien.
    const runner = db.createQueryRunner();
    await new RepairPotDistribution1798826400000().up(runner);
    await runner.release();
    expect(await rows('SELECT * FROM pot_distribution')).toEqual([]);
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

  describe('répartition après un changement', () => {
    const { APPROVED, PENDING, REJECTED } = StatusDeposit;
    const declare = (creationDate: string, status = PENDING) =>
      service.createDeposit(
        1,
        {
          amount: 110,
          memberId: 2,
          reasons: 'VERSEMENT',
          currency: 'EUR',
          creationDate,
        } as CreateDepositDto,
        status,
        user,
      );
    const withheld = async (...ids: number[]) =>
      (
        await rows(
          `SELECT fundAmount FROM deposit WHERE id IN (${ids.join()}) ORDER BY id`,
        )
      ).map((d) => d.fundAmount);

    it('un rejet, puis un rétablissement', async () => {
      const a = await declare('2027-03-05T00:00:00.000Z');
      const b = await declare('2027-03-06T00:00:00.000Z');
      const balance = (await cash()).amount;
      expect(await withheld(a.id, b.id)).toEqual([10, 0]);
      await service.updateDepositStatus(1, a.id, REJECTED, user);
      const saved = await service.updateDepositStatus(1, b.id, APPROVED, user);
      expect(saved.fundAmount).toBe(10);
      expect(await withheld(a.id, b.id)).toEqual([0, 10]);
      expect((await cash()).amount).toBe(balance + 110);
      await service.updateDepositStatus(1, a.id, PENDING, user);
      expect(await withheld(a.id, b.id)).toEqual([0, 10]);
    });

    it('une suppression et un changement de mois', async () => {
      const a = await declare('2027-04-05T00:00:00.000Z');
      const b = await declare('2027-04-06T00:00:00.000Z');
      const c = await declare('2027-04-07T00:00:00.000Z');
      await service.removeDeposit(1, a.id, user);
      expect(await withheld(b.id, c.id)).toEqual([10, 0]);
      await service.updateDeposit(
        1,
        b.id,
        { creationDate: '2027-05-06T00:00:00.000Z' } as never,
        user,
        true,
      );
      expect(await withheld(b.id, c.id)).toEqual([10, 10]);
    });

    it('deux versements simultanés ne retiennent le fonds qu’une fois', async () => {
      const before = (await cash()).amount;
      const paid = await Promise.all(
        [5, 6, 7].map((day) =>
          declare(`2027-06-0${day}T00:00:00.000Z`, APPROVED),
        ),
      );
      const shares = await withheld(...paid.map((d) => d.id));
      expect(shares.reduce((a, b) => a + b, 0)).toBe(10);
      expect((await cash()).amount).toBe(before + 330);
    });

    it('une erreur annule tout', async () => {
      const a = await declare('2027-07-05T00:00:00.000Z', APPROVED);
      const before = [await cash(), await oldColumns()];
      const spy = jest
        .spyOn(service as any, 'recalculateCashflow')
        .mockRejectedValueOnce(new Error('panne'));
      await expect(service.removeDeposit(1, a.id, user)).rejects.toThrow(
        'panne',
      );
      spy.mockRestore();
      expect([await cash(), await oldColumns()]).toEqual(before);
      expect(await withheld(a.id)).toEqual([10]);
    });
  });

  describe('remise du pot', () => {
    const clea = { username: 'clea' } as User;
    const give = (amount: number, period: string, recipientId = 2) =>
      service.createDistribution(1, { recipientId, amount, period }, user);
    const balance = async () => (await cash()).amount;

    it('est refusée tant que la tontine ne l’a pas activée', async () => {
      const before = await balance();
      await expect(give(100, '2026-12-05')).rejects.toThrow("n'est pas activé");
      expect(await balance()).toBe(before);
      await service.updateConfig(1, { potDistributionEnabled: true } as never);
    });

    it('baisse le solde, qui reste juste après un nouveau versement', async () => {
      const before = await balance();
      const saved = await give(1200.5, '2026-12-05');
      expect(saved).toMatchObject({
        amount: 1200.5,
        currency: 'EUR',
        confirmedAt: null,
        recipient: { id: 2, firstname: 'Clea' },
        distributedBy: { id: 1, firstname: 'Awa' },
      });
      expect(await balance()).toBeCloseTo(before - 1200.5, 2);
      await service.createDeposit(
        1,
        {
          amount: 50,
          memberId: 1,
          reasons: 'AUTRE',
          currency: 'EUR',
        } as CreateDepositDto,
        StatusDeposit.APPROVED,
        user,
      );
      expect(await balance()).toBeCloseTo(before - 1150.5, 2);
    });

    it('refuse un doublon, un pot trop grand et un membre inconnu', async () => {
      const before = await balance();
      await expect(give(10, '2026-12-28')).rejects.toThrow('déjà noté');
      await expect(give(before + 1, '2027-01-05')).rejects.toThrow('dépasse');
      await expect(give(10, '2027-01-05', 99)).rejects.toThrow(
        "n'appartient pas",
      );
      expect(await balance()).toBe(before);
    });

    it('deux enregistrements simultanés n’en gardent qu’un', async () => {
      const before = await balance();
      const results = await Promise.allSettled([
        give(100, '2027-02-05'),
        give(100, '2027-02-05'),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await balance()).toBeCloseTo(before - 100, 2);
    });

    it('seul le bénéficiaire confirme, et l’annulation rend le montant', async () => {
      const [last] = await service.getDistributions(1, 'clea');
      expect(last.recipient).toEqual({
        id: 2,
        firstname: 'Clea',
        lastname: 'C',
      });
      await expect(
        service.confirmDistribution(1, last.id, user),
      ).rejects.toThrow('Seul le bénéficiaire');
      await service.confirmDistribution(1, last.id, clea);
      const before = await balance();
      const [confirmed] = await service.getDistributions(1, 'awa');
      expect(confirmed.confirmedAt).toBeInstanceOf(Date);
      await service.removeDistribution(1, last.id, user);
      expect(await balance()).toBeCloseTo(before + 100, 2);
      expect(await service.getDistributions(1, 'awa')).toHaveLength(1);
    });
  });

  it('garde en base ce qui est supprimé, sans plus le compter', async () => {
    const events = new EventService(
      db,
      { create: async () => undefined } as unknown as NotificationService,
      service,
    );
    const state = async () => ({
      cash: await cash(),
      deposits: await service.getDeposits(1, 'awa'),
      contributions: await service.getMembersContributions(1, 'awa'),
      pots: await service.getDistributions(1, 'awa'),
      sanctions: await service.getSanctions(1, 'awa'),
      rapports: await service.getRapports(1, 'awa'),
      events: await events.findAll(1, 'awa'),
    });
    const before = await state();

    const deposit = await service.createDeposit(
      1,
      {
        amount: 300,
        memberId: 2,
        reasons: 'VERSEMENT',
        currency: 'EUR',
        creationDate: '2028-01-05T00:00:00.000Z',
      } as CreateDepositDto,
      StatusDeposit.APPROVED,
      user,
    );
    const give = () =>
      service.createDistribution(
        1,
        { recipientId: 2, amount: 40, period: '2028-01-05' },
        user,
      );
    const pot = await give();
    const sanction = await service.createSanction(1, {
      type: 'WARNING',
      description: 'Retard',
      memberId: 2,
    } as never);
    const rapport = await service.createRapport(1, 'awa', {
      title: 'Réunion',
      content: 'Texte',
    } as never);
    await rows(
      "INSERT INTO event (id, title, type, description, startDate, authorId, tontineId) VALUES (90, 'Fête', 'MEETING', '', '2028-01-05', 1, 1)",
    );
    const during = await state();
    expect(during.cash.amount).toBeCloseTo(before.cash.amount + 260, 2);
    expect(during.events).toHaveLength(before.events.length + 1);

    await service.removeDeposit(1, deposit.id, user);
    await service.removeDistribution(1, pot.id, user);
    await service.removeSanction(1, sanction.id, 'awa');
    await service.removeRapport(1, rapport.id, 'awa');
    await events.remove(90, user);

    expect(await state()).toEqual(before);
    for (const [table, id] of [
      ['deposit', deposit.id],
      ['pot_distribution', pot.id],
      ['sanction', sanction.id],
      ['rapport_meeting', rapport.id],
      ['event', 90],
    ]) {
      expect(
        await rows(
          `SELECT deletedAt, deletedById FROM \`${table}\` WHERE id = ${id}`,
        ),
      ).toEqual([{ deletedAt: expect.any(Date), deletedById: 1 }]);
    }
    // Une seconde suppression ne change ni la date ni l'auteur.
    await expect(service.removeDeposit(1, deposit.id, user)).rejects.toThrow(
      'not found',
    );
    expect(await service.getRapport(1, rapport.id, 'awa')).toBeNull();
    // Le même pot peut être noté de nouveau après une annulation.
    await service.removeDistribution(1, (await give()).id, user);
    expect(await state()).toEqual(before);
  });

  it("partage selon l'ancienneté, puis la reprend à la relance", async () => {
    const before = await service.getMembersContributions(1, 'awa');
    expect(before[0]).not.toHaveProperty('seniorityYears');
    await rows(
      'INSERT INTO member_seniority (tontineId, memberId, years, openingCapital) VALUES (1, 1, 3, 200), (1, 2, 1, 200)',
    );
    const members = await service.getMembersContributions(1, 'awa');
    expect(members.map((m) => m.seniorityYears)).toEqual([3, 1]);
    expect(members[0].capital).toBeGreaterThan(200);

    const balance = (await cash()).amount;
    const openingHistory = {
      total: 300,
      withdrawals: [{ name: 'Dia', amount: 50.5 }],
    };
    await service.update(1, { openingHistory });
    expect((await service.findOne(1)).openingHistory).toEqual(openingHistory);
    expect((await cash()).amount).toBe(balance);
    await expect(
      service.update(1, {
        openingHistory: { ...openingHistory, total: 50 },
      }),
    ).rejects.toThrow('dépassent');
    const { closureSummary } = await service.closeTontine(1, 'awa');
    const shares = closureSummary.memberShares;
    const sum = (key: 'shareAmount' | 'sharePercent') =>
      shares.reduce((acc, share) => acc + share[key], 0);
    expect(sum('shareAmount')).toBeCloseTo(balance, 2);
    expect(sum('sharePercent')).toBeCloseTo(100, 1);
    for (const share of shares) {
      expect(share.shareAmount).toBeCloseTo(
        share.capital + share.gainAmount,
        2,
      );
    }

    const [rapport] = await service.getRapports(1, 'awa');
    expect(rapport.author.id).toBe(1);
    expect(rapport.content.length).toBeGreaterThan(255);
    expect(rapport.content).toContain('Solde à la clôture');
    expect(rapport.content).toContain('POTS REMIS');
    expect(rapport.content).toContain('Retrait de Dia : -50,50 €');
    // Tous les mouvements sont expliqués, sans écart.
    expect(rapport.content).not.toContain('Autres mouvements');
    expect(rapport.attachmentFilename).toMatch(/\.pdf$/);
    await expect(service.closeTontine(1, 'awa')).rejects.toThrow();
    await expect(
      service.removeRapport(1, rapport.id, 'awa'),
    ).rejects.toThrow();
    expect(await service.getRapports(1, 'awa')).toHaveLength(1);
    await rows('DELETE FROM rapport_meeting');

    const next = await service.restartTontine(1, {});
    expect(
      await rows(
        `SELECT memberId, years, openingCapital FROM member_seniority WHERE tontineId = ${next.id} ORDER BY memberId`,
      ),
    ).toEqual(
      shares.map((share) => ({
        memberId: share.memberId,
        years: share.seniorityYears + 1,
        openingCapital: share.shareAmount,
      })),
    );

    await rows(
      `DELETE FROM tontine_members_member WHERE tontineId = ${next.id}`,
    );
    await rows(`DELETE FROM member_role WHERE tontineId = ${next.id}`);
    await rows(`DELETE FROM tontine WHERE id = ${next.id}`);
    await rows(
      "UPDATE tontine SET status = 'ACTIVE', closedAt = NULL, closureSnapshot = NULL WHERE id = 1",
    );
  });

  describe('signalement des membres', () => {
    const { UNPAID, LATE, OTHER } = ReportReason;
    let reports: MemberReportService;
    const NONE = { reports: 0, excluded: false, sanctioned: false };
    const mail = {
      sendMemberReportEmail: jest.fn(),
      sendReportAppealEmail: jest.fn(async () => true),
    };
    const ids: Record<string, number> = { awa: 1, clea: 2, sam: 3 };

    beforeAll(async () => {
      await rows(
        "INSERT INTO user (username, password, roles) VALUES ('sam', 'x', 'TONTINARD')",
      );
      await rows(
        "INSERT INTO member (id, firstname, lastname, phone, country, userUsername) VALUES (3,'Sam','S','0','FR','sam')",
      );
      await rows(
        'INSERT INTO tontine_members_member (tontineId, memberId) VALUES (1,3)',
      );
      await rows(
        "INSERT INTO member_role (userUsername, tontineId, role) VALUES ('sam', 1, 'TONTINARD')",
      );
      reports = new MemberReportService(
        db,
        {
          findByUsername: async (name: string) => ({
            id: ids[name],
            firstname: name,
          }),
          findOne: async () => ({ firstname: 'Sam', email: 'sam@test.fr' }),
        } as unknown as MemberService,
        service,
        mail as unknown as MailService,
      );
    });

    afterEach(() => delete process.env.SHARED_MEMBER_REPORTS);

    it('signale, puis retire sans effacer', async () => {
      const saved = await reports.create(1, 3, { reason: UNPAID }, 'awa');
      expect((await reports.findAll(1)).items).toEqual([
        {
          id: saved.id,
          reason: UNPAID,
          description: null,
          excluded: false,
          createdAt: expect.any(Date),
          contestedAt: null,
          contestation: null,
          maintainedAt: null,
          member: { id: 3, firstname: 'Sam', lastname: 'S' },
          author: { id: 1, firstname: 'Awa', lastname: 'A' },
        },
      ]);
      await expect(reports.withdraw(1, saved.id, 'sam')).rejects.toThrow(
        'vous concerne',
      );
      await expect(reports.withdraw(2, saved.id, 'awa')).rejects.toThrow();
      await reports.withdraw(1, saved.id, 'clea');
      expect((await reports.findAll(1)).items).toEqual([]);
      await expect(reports.withdraw(1, saved.id, 'awa')).rejects.toThrow(
        'introuvable',
      );
      expect(
        await rows('SELECT withdrawnAt, withdrawnById FROM member_report'),
      ).toEqual([{ withdrawnAt: expect.any(Date), withdrawnById: 2 }]);
    });

    it('refuse un non-membre et soi-même', async () => {
      await expect(
        reports.create(1, 99, { reason: UNPAID }, 'awa'),
      ).rejects.toThrow("n'appartient pas");
      await expect(
        reports.exclude(1, 1, { reason: UNPAID }, 'awa'),
      ).rejects.toThrow('vous-même');
      expect((await reports.findAll(1)).items).toEqual([]);
    });

    it('exclut et signale ensemble, ou pas du tout', async () => {
      const members = () =>
        rows(
          'SELECT memberId FROM tontine_members_member WHERE tontineId = 1 ORDER BY memberId',
        );
      const dto = { reason: OTHER, description: 'Parti sans payer' };
      const spy = jest
        .spyOn(service, 'removeMember')
        .mockRejectedValueOnce(new Error('panne'));
      await expect(reports.exclude(1, 3, dto, 'awa')).rejects.toThrow('panne');
      spy.mockRestore();
      expect((await reports.findAll(1)).items).toEqual([]);
      expect(await members()).toHaveLength(3);

      const before = [await cash(), await oldColumns()];
      await reports.exclude(1, 3, dto, 'awa');
      expect(await members()).toEqual([{ memberId: 1 }, { memberId: 2 }]);
      expect(await service.getMemberRoles('sam', 1)).toEqual([]);
      expect((await reports.findAll(1)).items).toMatchObject([
        { ...dto, excluded: true, member: { id: 3, firstname: 'Sam' } },
      ]);
      expect([await cash(), await oldColumns()]).toEqual(before);
    });

    it('sans partage, aucun avertissement ni information', async () => {
      expect(await reports.findWarning(1, 'sam', 'awa')).toEqual(NONE);
      expect(await reports.findMine('sam')).toEqual([]);
      expect(mail.sendMemberReportEmail).not.toHaveBeenCalled();
      // Activer plus tard ne partage pas les signalements déjà faits.
      process.env.SHARED_MEMBER_REPORTS = 'true';
      await rows("UPDATE member_report SET createdAt = '2026-12-01'");
      expect(await reports.findWarning(1, 'sam', 'awa')).toEqual(NONE);
    });

    it('avertit après le délai, sauf contestation, retrait ou ancienneté', async () => {
      process.env.SHARED_MEMBER_REPORTS = 'true';
      const { id } = await reports.create(
        1,
        2,
        { reason: UNPAID, description: 'Secret' },
        'awa',
      );
      await new Promise((done) => setTimeout(done, 200));
      expect(mail.sendMemberReportEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'sam@test.fr', reason: 'cotisation impayée' }),
      );
      const warnings = () => reports.findWarning(1, 'clea', 'awa');
      expect(await warnings()).toEqual(NONE);
      await rows(
        `UPDATE member_report SET shareFrom = NOW() - INTERVAL 2 DAY WHERE id = ${id}`,
      );
      const shown = { reports: 1, excluded: false, sanctioned: false };
      expect(await warnings()).toEqual(shown);
      expect(await reports.findWarning(1, 'awa', 'awa')).toEqual(NONE);

      expect(await reports.findMine('clea')).toMatchObject([
        { id, description: 'Secret', tontineTitle: 'Amicales' },
      ]);
      await expect(reports.contest(id, 'Faux', 'awa')).rejects.toThrow(
        'introuvable',
      );
      await reports.contest(id, 'Faux', 'clea');
      expect(await warnings()).toEqual(NONE);
      await expect(reports.contest(id, 'Encore', 'clea')).rejects.toThrow(
        'déjà contesté',
      );
      await expect(reports.maintain(1, id, 'clea')).rejects.toThrow(
        'vous concerne',
      );
      await expect(reports.maintain(1, id, 'awa')).rejects.toThrow(
        'Un autre membre du bureau',
      );
      await expect(reports.appeal(id, 'Faux', 'clea')).rejects.toThrow(
        'Aucun recours',
      );
      await reports.maintain(1, id, 'sam');
      expect(await warnings()).toEqual(shown);

      await expect(reports.appeal(id, 'Faux', 'sam')).rejects.toThrow();
      await reports.appeal(id, 'Payé', 'clea');
      expect(mail.sendReportAppealEmail).toHaveBeenCalledWith(id);
      expect(await warnings()).toEqual(NONE);
      await expect(reports.appeal(id, 'Encore', 'clea')).rejects.toThrow();
      await rows(
        `UPDATE member_report SET appealRejectedAt = NOW() WHERE id = ${id}`,
      );
      expect(await warnings()).toEqual(shown);

      await rows(
        `UPDATE member_report SET createdAt = NOW() - INTERVAL 367 DAY WHERE id = ${id}`,
      );
      expect(await warnings()).toEqual(NONE);
      await rows(`UPDATE member_report SET createdAt = NOW() WHERE id = ${id}`);
      expect(await warnings()).toEqual(shown);
      await reports.withdraw(1, id, 'awa');
      expect(await warnings()).toEqual(NONE);
      expect(await reports.findMine('clea')).toEqual([]);
    });

    it('ne partage pas un retard ou un autre motif, sauf exclusion', async () => {
      process.env.SHARED_MEMBER_REPORTS = 'true';
      mail.sendMemberReportEmail.mockClear();
      const late = await reports.create(1, 2, { reason: LATE }, 'awa');
      const dto = { reason: OTHER, description: 'Insultes' };
      const other = await reports.create(1, 2, dto, 'awa');
      await new Promise((done) => setTimeout(done, 200));
      expect(mail.sendMemberReportEmail).not.toHaveBeenCalled();
      expect(await reports.findMine('clea')).toEqual([]);
      await expect(reports.maintain(1, late.id, 'sam')).rejects.toThrow(
        'Aucune contestation',
      );
      await reports.withdraw(1, late.id, 'awa');
      await reports.withdraw(1, other.id, 'awa');

      const removal = jest.spyOn(service, 'removeMember').mockResolvedValue(undefined as never);
      const { id } = await reports.exclude(1, 2, dto, 'awa');
      removal.mockRestore();
      expect(await reports.findMine('clea')).toMatchObject([{ id }]);
      await reports.withdraw(1, id, 'awa');
    });

    it('enregistre les vérifications et les limite par jour', async () => {
      await rows('DELETE FROM member_warning_check');
      const check = (name: string) => reports.findWarning(1, name, 'sam');
      await check('clea');
      expect(await rows('SELECT id FROM member_warning_check')).toEqual([]);

      process.env.SHARED_MEMBER_REPORTS = 'true';
      await check('clea');
      await check('inconnu');
      expect(
        await rows(
          'SELECT tontineId, viewerId, memberId FROM member_warning_check ORDER BY id',
        ),
      ).toEqual([
        { tontineId: 1, viewerId: 3, memberId: 2 },
        { tontineId: 1, viewerId: 3, memberId: null },
      ]);
      for (let i = 2; i < WARNING_CHECKS_PER_DAY; i++) await check('clea');
      await expect(check('clea')).rejects.toMatchObject({ status: 429 });
      await reports.findWarning(1, 'clea', 'awa');
      await rows(
        'UPDATE member_warning_check SET createdAt = NOW() - INTERVAL 25 HOUR',
      );
      await check('clea');
    });

    it('compte une suspension ou une exclusion, pas une amende', async () => {
      process.env.SHARED_MEMBER_REPORTS = 'true';
      const warning = () => reports.findWarning(1, 'clea', 'awa');
      const sanction = async (type: string) => {
        const { id } = await service.createSanction(1, {
          type,
          description: 'Retard',
          memberId: 2,
        });
        await reports.syncSanction(1, id, 'awa');
        await rows(
          'UPDATE member_report SET shareFrom = NOW() - INTERVAL 1 DAY WHERE memberId = 2',
        );
        return id;
      };
      await sanction('FINANCIAL');
      expect(await warning()).toEqual(NONE);
      const id = await sanction('SUSPENSION');
      await reports.syncSanction(1, id, 'awa');
      expect(await warning()).toEqual({ ...NONE, sanctioned: true });
      expect(await reports.findMine('clea')).toHaveLength(1);

      await service.updateSanction(1, id, { type: 'EXCLUSION' } as never);
      await reports.syncSanction(1, id, 'awa');
      expect(await warning()).toEqual({
        reports: 0,
        excluded: true,
        sanctioned: true,
      });
      await service.removeSanction(1, id, 'awa');
      await reports.syncSanction(1, id, 'awa');
      expect(await warning()).toEqual(NONE);
    });

    it('met de côté une table du même nom mais différente', async () => {
      const runner = db.createQueryRunner();
      const migration = new MemberReport1798830000000();
      await migration.up(runner);
      expect(await rows('SELECT id FROM member_report')).toHaveLength(7);
      await rows('RENAME TABLE member_report TO garde');
      await rows('CREATE TABLE member_report (id int)');
      await rows('INSERT INTO member_report VALUES (42)');
      // Les noms de contraintes sont uniques dans la base.
      await rows('CREATE TABLE copie AS SELECT * FROM garde');
      await rows('DROP TABLE garde');
      await migration.up(runner);
      await new MemberReportSafeguards1798851600000().up(runner);
      await runner.release();
      expect(await rows('SELECT id FROM member_report_ancien')).toEqual([
        { id: 42 },
      ]);
      await rows('INSERT INTO member_report SELECT * FROM copie');
      expect((await reports.findAll(1)).items).toHaveLength(1);
    });
  });

  describe("défi d'épargne", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const daysAgo = (days: number) =>
      new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
    let challenges: SavingsChallengeService;
    let id: number;
    let before: unknown[];
    const create = (values = {}) =>
      challenges.create(
        1,
        {
          title: ' Défi de Noël ',
          firstAmount: 500,
          increment: 500,
          stepCount: 10,
          rhythm: 'WEEKLY',
          startDate: daysAgo(8),
          ...values,
        },
        'awa',
      );

    beforeAll(async () => {
      challenges = new SavingsChallengeService(db, service);
      before = [await cash(), await oldColumns()];
    });

    it('est refusé tant que la tontine ne l’a pas activé', async () => {
      await expect(create()).rejects.toThrow('pas activés');
      await service.updateConfig(1, { savingsChallengeEnabled: true } as never);
    });

    it('un seul défi en cours, même avec deux créations simultanées', async () => {
      const results = await Promise.allSettled([create(), create()]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const list = await challenges.findAll(1, 'clea');
      expect(list).toEqual([
        {
          id: expect.any(Number),
          title: 'Défi de Noël',
          firstAmount: 500,
          increment: 500,
          stepCount: 10,
          rhythm: 'WEEKLY',
          startDate: daysAgo(8),
          currency: 'EUR',
          stoppedAt: null,
          participants: [],
        },
      ]);
      id = list[0].id;
    });

    it('chacun coche pour soi et voit l’avancée de tous', async () => {
      const tick = (step: number, done: boolean, name: string) =>
        challenges.setStep(1, id, step, done, name);
      await expect(tick(1, true, 'awa')).rejects.toThrow('ne participez pas');
      await Promise.all([
        challenges.join(1, id, 'awa'),
        challenges.join(1, id, 'awa'),
      ]);
      await challenges.join(1, id, 'clea');
      await Promise.all([tick(2, true, 'awa'), tick(2, true, 'awa')]);
      await tick(1, true, 'awa');
      await tick(1, true, 'clea');
      await tick(1, false, 'clea');
      await expect(tick(4, true, 'awa')).rejects.toThrow('pas encore');
      await expect(tick(0, true, 'awa')).rejects.toThrow("n'existe pas");
      await expect(tick(11, true, 'awa')).rejects.toThrow("n'existe pas");
      const [{ participants }] = await challenges.findAll(1, 'clea');
      expect(participants).toEqual([
        { member: { id: 1, firstname: 'Awa', lastname: 'A' }, steps: [1, 2] },
        { member: { id: 2, firstname: 'Clea', lastname: 'C' }, steps: [] },
      ]);
    });

    it('ni un étranger ni une autre tontine n’y accède', async () => {
      await expect(challenges.findAll(1, 'sam')).rejects.toThrow('pas membre');
      await expect(challenges.join(1, id, 'sam')).rejects.toThrow('pas membre');
      await expect(challenges.join(1, id + 1, 'awa')).rejects.toThrow(
        'introuvable',
      );
    });

    it('quitter efface ses étapes, arrêter garde celles du groupe', async () => {
      await challenges.setStep(1, id, 1, true, 'clea');
      await challenges.leave(1, id, 'clea');
      expect(
        await rows('SELECT step FROM savings_challenge_step'),
      ).toHaveLength(2);
      const [stopped] = await challenges.stop(1, id, 'awa');
      expect(stopped.stoppedAt).toBeInstanceOf(Date);
      expect(stopped.participants).toHaveLength(1);
      await expect(challenges.setStep(1, id, 1, false, 'awa')).rejects.toThrow(
        'arrêté',
      );
    });

    it('un défi terminé ou arrêté laisse la place au suivant', async () => {
      await create({ startDate: daysAgo(30), stepCount: 2 });
      expect(await create({ startDate: daysAgo(0) })).toHaveLength(3);
      await expect(create()).rejects.toThrow('déjà en cours');
    });

    it('ne touche ni au solde ni aux versements', async () => {
      await service['recalculateCashflow'](1);
      expect([await cash(), await oldColumns()]).toEqual(before);
    });

    it('migration relançable, qui met de côté une ancienne table', async () => {
      const runner = db.createQueryRunner();
      const migration = new SavingsChallenge1798844400000();
      await migration.up(runner);
      expect(await challenges.findAll(1, 'awa')).toHaveLength(3);
      await rows('DROP TABLE savings_challenge_step');
      await rows('CREATE TABLE savings_challenge_step (id int)');
      await migration.up(runner);
      await runner.release();
      expect(await rows('SELECT * FROM savings_challenge_step_ancien')).toEqual(
        [],
      );
      expect(await challenges.findAll(1, 'awa')).toHaveLength(3);
    });
  });

  it('désactiver une tontine la masque sans rien effacer', async () => {
    await rows(
      "INSERT INTO member_role (userUsername, tontineId, role) VALUES ('awa', 1, 'PRESIDENT')",
    );
    const count = async () =>
      (
        await rows(`SELECT
          (SELECT COUNT(*) FROM deposit) AS deposits,
          (SELECT COUNT(*) FROM pot_distribution) AS pots,
          (SELECT COUNT(*) FROM member_role WHERE tontineId = 1) AS roles,
          (SELECT COUNT(*) FROM tontine_members_member WHERE tontineId = 1) AS members`)
      )[0];
    const before = [await cash(), await oldColumns(), await count()];
    const member = { id: 1 } as never;
    expect(await service.findTontineByMember(member)).toHaveLength(1);
    expect(await service.getMemberRoles('awa', 1)).toHaveLength(1);

    expect(await service.deactivate(1, 'awa')).toEqual({ success: true });

    expect([await cash(), await oldColumns(), await count()]).toEqual(before);
    const [saved] = await rows(
      'SELECT isActive, deactivatedAt, deactivatedById FROM tontine WHERE id = 1',
    );
    expect(saved).toEqual({
      isActive: 0,
      deactivatedAt: expect.any(Date),
      deactivatedById: 1,
    });
    expect(await service.findTontineByMember(member)).toEqual([]);
    expect(await service.getMemberRoles('awa', 1)).toEqual([]);
    expect(await service.findOne(1)).toBeNull();
    await expect(service.getDeposits(1, 'awa')).rejects.toThrow('not found');
    await expect(service.deactivate(1, 'awa')).rejects.toThrow('not found');
  });

  it('se retire sans toucher aux montants', async () => {
    const before = [await cash(), await oldColumns()];
    await undoThrough(1798822800000);
    expect([await cash(), await oldColumns()]).toEqual(before);
  });
});
