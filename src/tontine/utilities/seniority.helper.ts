import { Deposit } from '../entities/deposit.entity';
import { PotDistribution } from '../entities/pot-distribution.entity';
import { StatusDeposit } from '../enum/status-deposit';
import { fundOf, isContribution, periodKey, roundToCents } from './fund.helper';

type LoopPeriod = Parameters<typeof periodKey>[1];

export interface SeniorityInput {
  memberId: number;
  years: number;
  /** Argent de départ, plus le fonds versé depuis. */
  capital: number;
}

export interface SeniorityShare {
  memberId: number;
  capital: number;
  seniorityYears: number;
  gainAmount: number;
  sharePercent: number;
  shareAmount: number;
}

/**
 * Chacun garde son argent ; les gains (ou les pertes), c'est-à-dire le reste de
 * la caisse, sont partagés selon argent × années. Les montants arrondis font
 * exactement `cash`.
 */
export function shareBySeniority(
  members: SeniorityInput[],
  cash: number,
): SeniorityShare[] {
  const weights = members.map((m) => Math.max(0, m.capital * m.years));
  const total = weights.reduce((a, b) => a + b, 0);
  const capital = members.reduce((acc, m) => acc + m.capital, 0);
  const gains = roundToCents(cash - capital);

  const shares = members.map((m, i) => {
    const ratio = total > 0 ? weights[i] / total : 1 / members.length;
    const gainAmount = roundToCents(gains * ratio);
    return {
      memberId: m.memberId,
      capital: roundToCents(m.capital),
      seniorityYears: m.years,
      gainAmount,
      sharePercent: roundToCents(ratio * 100),
      shareAmount: roundToCents(m.capital + gainAmount),
    };
  });

  // Les centimes d'arrondi vont à la plus grande part.
  const rest = roundToCents(
    cash - shares.reduce((acc, s) => acc + s.shareAmount, 0),
  );
  if (rest !== 0 && shares.length > 0) {
    const largest = shares.reduce((a, b) =>
      b.shareAmount > a.shareAmount ? b : a,
    );
    largest.gainAmount = roundToCents(largest.gainAmount + rest);
    largest.shareAmount = roundToCents(largest.shareAmount + rest);
  }
  return shares;
}

/**
 * Cotisations de la période en cours, hors fonds, pas encore remises : elles
 * iront au bénéficiaire du pot et ne sont pas un gain.
 */
export function pendingPot(
  deposits: Deposit[],
  distributions: PotDistribution[],
  loopPeriod: LoopPeriod,
  now = new Date(),
): number {
  const current = periodKey(now, loopPeriod);
  const inPeriod = (date: Date) => periodKey(date, loopPeriod) === current;
  const collected = deposits
    .filter(
      (d) =>
        d.status === StatusDeposit.APPROVED &&
        isContribution(d) &&
        inPeriod(d.creationDate),
    )
    .reduce((acc, d) => acc + d.amount - fundOf(d), 0);
  const handedOut = distributions
    .filter((d) => inPeriod(d.period))
    .reduce((acc, d) => acc + d.amount, 0);
  return roundToCents(Math.max(0, collected - handedOut));
}
