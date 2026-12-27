import { ConfigTontine } from '../entities/config-tontine.entity';
import { Deposit } from '../entities/deposit.entity';
import { StatusDeposit } from '../enum/status-deposit';

type LoopPeriod = ConfigTontine['loopPeriod'];

/** Au centime près : les calculs décimaux laissent des résidus. */
export const roundToCents = (amount: number) => Math.round(amount * 100) / 100;

const normalizedReason = (deposit: Pick<Deposit, 'reasons'>) =>
  (deposit.reasons ?? '').trim().toLowerCase();

/** Ancienne façon de faire : le fonds est un versement à part. */
export const isFundDeposit = (deposit: Pick<Deposit, 'reasons'>) =>
  normalizedReason(deposit).startsWith('fond');

/**
 * Seule une cotisation contient une part de fonds : ni sanction, ni
 * remboursement, ni motif libre. Mêmes règles que `depositKindOf` dans l'app.
 */
export const isContribution = (deposit: Pick<Deposit, 'reasons'>) => {
  const reason = normalizedReason(deposit);
  return (
    reason === '' || reason === 'versement' || reason.startsWith('cotisation')
  );
};

/** Ce qui va au fonds dans ce versement. */
export const fundOf = (
  deposit: Pick<Deposit, 'reasons' | 'amount' | 'fundAmount'>,
) => (isFundDeposit(deposit) ? deposit.amount : (deposit.fundAmount ?? 0));

/**
 * Fonds dû par un membre pour une période, au moment du versement. Sans ordre
 * de passage (enchères), chaque membre compte pour une part.
 */
export function fundDueFor(config: ConfigTontine, memberId: number): number {
  if (!config.fundEnabled) {
    return 0;
  }
  const orders = config.partOrders ?? [];
  const shares = orders.length
    ? orders.filter((order) => (order.member?.id ?? order.memberId) === memberId)
        .length
    : 1;
  return roundToCents((config.fundPerShare ?? 0) * shares);
}

/** Même clé = même période. La date est lue telle qu'elle est écrite (UTC). */
export function periodKey(date: Date, period: LoopPeriod): string {
  const day = new Date(date);
  if (period === 'MONTHLY') {
    return day.toISOString().slice(0, 7);
  }
  if (period === 'WEEKLY') {
    // La semaine commence le lundi.
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  }
  return day.toISOString().slice(0, 10);
}

/**
 * Part du fonds retenue sur un versement : le fonds est pris en premier, et une
 * seule fois par période. `others` : autres versements du même membre.
 *
 * `deposit.fundDue` est figé à la création, donc un changement de réglage ne
 * modifie jamais un ancien versement.
 */
export function computeFundAmount(
  deposit: Deposit,
  others: Deposit[],
  period: LoopPeriod,
): number {
  if (!isContribution(deposit)) {
    return 0;
  }
  const key = periodKey(deposit.creationDate, period);
  const alreadyWithheld = others
    .filter(
      (other) =>
        other.id !== deposit.id &&
        other.status !== StatusDeposit.REJECTED &&
        periodKey(other.creationDate, period) === key,
    )
    .reduce((total, other) => total + fundOf(other), 0);
  const missing = Math.max(0, (deposit.fundDue ?? 0) - alreadyWithheld);
  return roundToCents(Math.min(deposit.amount, missing));
}
