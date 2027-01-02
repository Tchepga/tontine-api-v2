import { StatusDeposit } from '../enum/status-deposit';
import {
  buildClosureReport,
  ClosureReportInput,
  closureReportPdf,
  closureReportText,
} from './closure-report.helper';

const deposit = (memberId: number, amount: number, extra = {}) =>
  ({
    amount,
    status: StatusDeposit.APPROVED,
    creationDate: new Date('2026-01-05T00:00:00Z'),
    reasons: 'Cotisation',
    fundAmount: 0,
    author: { id: memberId },
    ...extra,
  }) as never;

const share = (memberId: number, firstname: string, extra = {}) => ({
  memberId,
  firstname,
  lastname: '',
  totalDeposits: 1000,
  sharePercent: 50,
  shareAmount: 450,
  ...extra,
});

const input = (
  extra: Partial<ClosureReportInput> = {},
): ClosureReportInput => ({
  tontineTitle: 'Amis',
  closedAt: new Date('2027-01-01T23:30:00Z'),
  closedBy: 'Awa',
  openingBalance: 100,
  deposits: [deposit(1, 1000, { fundAmount: 50 }), deposit(2, 1000)],
  distributions: [
    {
      amount: 1200,
      period: new Date('2026-01-01T00:00:00Z'),
      recipient: { id: 2, firstname: 'Cléa' },
    },
  ] as never,
  partOrders: [],
  loopPeriod: 'MONTHLY',
  snapshot: {
    remainingBalance: 900,
    currency: 'EUR',
    cashflowAmount: 900,
    dividendes: 0,
    memberShares: [share(1, 'Awa'), share(2, 'Cléa')],
  },
  ...extra,
});

describe('rapport de clôture', () => {
  it('explique le solde, de départ à la clôture', () => {
    const report = buildClosureReport(input());
    expect(report.balance).toEqual([
      ['Solde de départ', '100,00 €'],
      ['Versements validés, hors fonds', '1 950,00 €'],
      ['Fonds', '50,00 €'],
      ['Pots remis (1)', '-1 200,00 €'],
    ]);
    expect(report.pots.rows).toEqual([['janvier 2026', 'Cléa', '1 200,00 €']]);
    expect(closureReportText(report)).toContain(
      'janvier 2026 : Cléa, 1 200,00 €',
    );
    expect(report.finalBalance[1]).toBe('900,00 €');
    // 23h30 UTC : déjà le lendemain pour les membres.
    expect(report.facts).toContainEqual(['Clôturée le', '02/01/2027']);
    expect(report.history).toEqual([]);
    expect(report.members.header).toHaveLength(4);
  });

  // Copie anonyme des Amicales 2026, avec le départ corrigé.
  it.each([true, false])(
    "détaille les pots remis avant leur suivi dans l'app (dernier noté : %s)",
    (lastRecorded) => {
      const month = (m: number) => new Date(Date.UTC(2026, m, 1));
      const months = Array.from({ length: 12 }, (_, m) => m);
      const person = (m: number) => ({
        id: (m % 2) + 1,
        firstname: `P${m % 2}`,
      });
      const base = input();
      const report = buildClosureReport({
        ...base,
        openingBalance: -13236.8,
        history: {
          total: 3000,
          withdrawals: [
            { name: 'Dia', amount: 700.56 },
            { name: 'Éli', amount: 61 },
          ],
        },
        deposits: [
          deposit(1, 2275.24, {
            reasons: 'Report solde 2025 — P0',
            creationDate: new Date('2025-12-31T00:00:00Z'),
          }),
          ...months.flatMap((m) => [
            deposit(1, 1200, {
              creationDate: month(m),
              reasons: 'Cotisation Mois 2026',
            }),
            deposit(2, 120, { creationDate: month(m), reasons: 'Fond Mois' }),
          ]),
        ],
        partOrders: months.map((m) => ({
          order: m + 1,
          period: month(m),
          member: person(m),
        })) as never,
        distributions: (lastRecorded
          ? [{ amount: 1200, period: month(11), recipient: person(11) }]
          : []) as never,
        snapshot: {
          ...base.snapshot,
          remainingBalance: lastRecorded ? 3678.44 : 4878.44,
        },
      });
      // Même départ que la caisse : rien à signaler, rien retiré deux fois.
      expect(report.history).toEqual([
        ['Total avant les retraits', '3 000,00 €'],
        ['Retrait de Dia', '-700,56 €'],
        ["Retrait d'Éli", '-61,00 €'],
        ['Départ', '2 238,44 €'],
      ]);
      const count = lastRecorded ? 12 : 11;
      expect(report.balance).toEqual([
        ['Solde de départ', '2 238,44 €'],
        ['Versements validés, hors fonds', '14 400,00 €'],
        ['Fonds', '1 440,00 €'],
        [
          `Pots remis (${count})`,
          `-${count === 12 ? '14 400' : '13 200'},00 €`,
        ],
      ]);
      expect(report.pots.rows).toHaveLength(count);
      expect(report.pots.rows[0]).toEqual([
        'janvier 2026',
        'P0 *',
        '1 200,00 €',
      ]);
      if (lastRecorded) {
        expect(report.pots.rows[11]).toEqual([
          'décembre 2026',
          'P1',
          '1 200,00 €',
        ]);
      }
      expect(report.notes[0]).toMatch(/^\* Remis avant/);
      // Le report de 2025 n'est pas un versement de l'année.
      expect(report.members.rows[0][2]).toBe('14 400,00 €');
      expect(report.facts[0]).toEqual(['Premier versement', '01/01/2026']);
    },
  );

  it('signale un départ noté différent de celui de la caisse', () => {
    const report = buildClosureReport(
      input({ history: { total: 150, withdrawals: [] } }),
    );
    expect(report.notes[0]).toContain('Le départ noté (150,00 €)');
    expect(report.finalBalance[1]).toBe('900,00 €');
  });

  it("signale un écart, les versements en attente et d'anciens membres", () => {
    const base = input();
    const report = buildClosureReport({
      ...base,
      deposits: [
        ...base.deposits,
        deposit(3, 200),
        deposit(1, 80, { status: StatusDeposit.PENDING }),
        deposit(1, 70, { status: StatusDeposit.REJECTED }),
      ],
    });
    expect(report.balance).toContainEqual(['Autres mouvements', '-200,00 €']);
    expect(report.notes.join()).toContain('anciens membres : 200,00 €');
    expect(report.notes.join()).toContain('non comptés : 1, soit 80,00 €');
  });

  it("présente une perte partagée selon l'ancienneté comme une perte", () => {
    const base = input();
    const report = buildClosureReport({
      ...base,
      openingBalance: -1,
      snapshot: {
        ...base.snapshot,
        memberShares: [
          share(1, 'Awa', { capital: 500, seniorityYears: 5, gainAmount: -50 }),
          share(2, 'Cléa', {
            capital: 460,
            seniorityYears: 1,
            gainAmount: -10,
          }),
        ],
      },
    });
    expect(report.members.header).toContain('Part des pertes');
    expect(report.notes).toContain('Perte totale à partager : 60,00 €.');
    expect(report.notes.join()).toContain(
      "l'argent des membres fait 960,00 € au total, mais la caisse ne contient que 900,00 €. Les 60,00 € manquants",
    );
    expect(closureReportText(report)).toContain('• Perte : -50,00 €');
    expect(report.balance[0][0]).toContain("hors de l'app");
  });

  it("parle d'ajustement, pas de perte, si l'écart date d'avant le départ", () => {
    const base = input();
    const build = (gainAmount: number, capital: number) =>
      buildClosureReport({
        ...base,
        history: { total: 400, withdrawals: [{ name: 'Dia', amount: 300 }] },
        snapshot: {
          ...base.snapshot,
          memberShares: [
            // Départ 100 pour 160 aux membres, puis 50 de fonds.
            share(1, 'Awa', { capital: 110, seniorityYears: 5, gainAmount }),
            share(2, 'Cléa', { capital, seniorityYears: 1, gainAmount: -10 }),
          ],
        },
      });
    const report = build(-50, 100);
    const text = closureReportText(report);
    expect(text).not.toMatch(/perte/i);
    expect(text).toContain('• Ajustement : -50,00 €');
    expect(text).toContain(
      "Ajustement des retraits d'avant le départ : -60,00 €. Après ces retraits, il restait 100,00 € en caisse, pour 160,00 € appartenant aux membres.",
    );
    // Une perte survenue après le départ reste une perte.
    expect(closureReportText(build(-70, 100))).toContain('• Perte : -70,00 €');
  });

  it("montre le départ et le fonds quand il n'y a rien à partager", () => {
    const base = input();
    const report = buildClosureReport({
      ...base,
      snapshot: {
        ...base.snapshot,
        memberShares: [
          // -0 : reste d'une soustraction décimale.
          share(1, 'Awa', { capital: 450, seniorityYears: 5, gainAmount: -0 }),
          share(2, 'Cléa', { capital: 450, seniorityYears: 1, gainAmount: 0 }),
        ],
      },
    });
    expect(report.members.rows).toContainEqual([
      'Awa',
      '5 ans',
      '1 000,00 €',
      '400,00 €',
      '50,00 €',
      '450,00 €',
    ]);
    expect(closureReportText(report)).not.toMatch(/perte|gain|ajustement/i);
  });

  it('additionne départ, versements et pots reçus, avec un total', () => {
    const base = input();
    const report = buildClosureReport({
      ...base,
      correctedAt: new Date('2027-01-03T10:00:00Z'),
      snapshot: {
        ...base.snapshot,
        memberShares: [
          share(1, 'Awa', {
            capital: 150,
            seniorityYears: 5,
            gainAmount: 0,
            shareAmount: 1100,
          }),
          share(2, 'Cléa', {
            capital: 0,
            seniorityYears: 1,
            gainAmount: 0,
            shareAmount: -200,
          }),
        ],
      },
    });
    expect(report.members.rows[0]).toEqual([
      'Awa',
      '5 ans',
      '100,00 €',
      '1 000,00 €',
      '0,00 €',
      '1 100,00 €',
    ]);
    expect(report.members.total).toEqual([
      'Total',
      '',
      '100,00 €',
      '2 000,00 €',
      '-1 200,00 €',
      '900,00 €',
    ]);
    expect(closureReportText(report)).toContain('Total\n• Au départ');

    const order = (id: number, month: string) =>
      ({ member: { id }, period: new Date(`2026-${month}-01`) }) as never;
    const { members } = buildClosureReport({
      ...base,
      snapshot: {
        ...base.snapshot,
        memberShares: [
          share(1, 'Awa', { capital: 450, seniorityYears: 5, gainAmount: 0 }),
          share(2, 'Cléa', { capital: 450, seniorityYears: 1, gainAmount: 0 }),
        ],
      },
      partOrders: [order(1, '01'), order(2, '02'), order(1, '03')],
    });
    expect(members.header[1]).toBe('Parts');
    expect(members.rows.map((row) => row.slice(0, 3))).toEqual([
      ['Awa', '2', '5 ans'],
      ['Cléa', '1', '1 an'],
    ]);
    // Un seul tableau : le mois du pot est dans la ligne du membre.
    expect(report.pots.rows).toEqual([]);
    expect(closureReportText(report)).toContain('-1 200,00 € (janv.)');
    expect(report.facts).toContainEqual(['Rapport corrigé le', '03/01/2027']);
  });

  it("partage ce qui reste du départ quand il n'est à personne", () => {
    const base = input();
    const data = {
      ...base,
      history: { total: 400, withdrawals: [{ name: 'Dia', amount: 300 }] },
      deposits: [deposit(1, 1000, { fundAmount: 50 }), deposit(2, 1000)],
      snapshot: {
        ...base.snapshot,
        memberShares: [
          share(1, 'Awa', {
            capital: 90,
            seniorityYears: 5,
            gainAmount: 50,
            shareAmount: 1090,
          }),
          share(2, 'Cléa', {
            capital: 0,
            seniorityYears: 1,
            gainAmount: 10,
            shareAmount: -190,
          }),
        ],
      },
    };
    const report = buildClosureReport(data);
    const byOpening = buildClosureReport({ ...data, sharedByOpening: true });
    expect(byOpening.members.header).not.toContain('Ancienneté');
    expect(byOpening.notes.join()).toContain(
      'Le reste de la caisse est partagé selon ce que chacun avait au départ.',
    );
    expect(report.members.header).toContain('Reste partagé');
    expect(report.members.header).toContain('Ancienneté');
    expect(report.members.total).toContain('60,00 €');
    expect(report.notes.join()).toContain(
      'sur les 100,00 € du départ, 40,00 € appartiennent aux membres. Les 60,00 € restants',
    );
    expect(closureReportText(report)).not.toMatch(/perte|gain/i);
  });

  it('produit un PDF, même vide ou sur plusieurs pages', async () => {
    const base = input();
    const empty = { ...base.snapshot, memberShares: [] };
    const many = {
      ...base.snapshot,
      currency: 'FCFA',
      memberShares: Array.from({ length: 80 }, (_, i) => share(i, `M${i}`)),
    };
    for (const snapshot of [empty, many]) {
      const report = buildClosureReport({
        ...base,
        deposits: [],
        distributions: [],
        snapshot,
      });
      const pdf = await closureReportPdf(report);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });
});
