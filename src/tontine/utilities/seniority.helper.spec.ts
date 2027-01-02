import { pendingPot, shareBySeniority } from './seniority.helper';

describe('Parts selon l’ancienneté', () => {
  const members = [
    { memberId: 1, years: 3, capital: 200 },
    { memberId: 2, years: 1, capital: 200 },
  ];

  it('rend à chacun son argent et partage les gains', () => {
    const [a, b] = shareBySeniority(members, 500);
    expect(a).toMatchObject({
      sharePercent: 75,
      gainAmount: 75,
      shareAmount: 275,
    });
    expect(b).toMatchObject({
      sharePercent: 25,
      gainAmount: 25,
      shareAmount: 225,
    });
  });

  it('partage une perte de la même façon', () => {
    const shares = shareBySeniority(members, 360);
    expect(shares.map((s) => s.shareAmount)).toEqual([170, 190]);
  });

  it('tombe juste au centime', () => {
    const three = [1, 2, 3].map((memberId) => ({
      memberId,
      years: 1,
      capital: 10,
    }));
    const shares = shareBySeniority(three, 40);
    const total = shares.reduce((acc, s) => acc + s.shareAmount, 0);
    expect(total).toBeCloseTo(40, 5);
  });

  it('partage à égalité sans argent ni ancienneté', () => {
    const shares = shareBySeniority(
      members.map((m) => ({ ...m, capital: 0 })),
      10,
    );
    expect(shares.map((s) => s.shareAmount)).toEqual([5, 5]);
  });

  it('met de côté le pot du mois pas encore remis', () => {
    const now = new Date('2027-01-20');
    const deposit = (amount: number, month: string, extra = {}) =>
      ({
        amount,
        status: 'VALIDATED',
        reasons: 'Cotisation',
        fundAmount: 10,
        creationDate: new Date(`${month}-05`),
        ...extra,
      }) as never;
    const deposits = [
      deposit(110, '2027-01'),
      deposit(110, '2027-01'),
      deposit(110, '2026-12'),
      deposit(110, '2027-01', { status: 'PENDING' }),
      deposit(50, '2027-01', { reasons: 'Sanction' }),
    ];
    expect(pendingPot(deposits, [], 'MONTHLY', now)).toBe(200);
    const pot = { amount: 200, period: new Date('2027-01-05') } as never;
    expect(pendingPot(deposits, [pot], 'MONTHLY', now)).toBe(0);
  });
});
