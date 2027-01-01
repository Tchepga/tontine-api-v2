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
  distributions: [{ amount: 1200 }] as never,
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
      ['Versements validés', '2 000,00 €'],
      ['Pots remis (1)', '-1 200,00 €'],
    ]);
    expect(report.finalBalance[1]).toBe('900,00 €');
    // 23h30 UTC : déjà le lendemain pour les membres.
    expect(report.facts).toContainEqual(['Clôturée le', '02/01/2027']);
    expect(report.notes[0]).toBe('Dont fonds dans les versements : 50,00 €.');
    expect(report.members.header).toHaveLength(4);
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
    expect(closureReportText(report)).toContain('• Perte : -50,00 €');
    expect(report.balance[0][0]).toContain("hors de l'app");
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
