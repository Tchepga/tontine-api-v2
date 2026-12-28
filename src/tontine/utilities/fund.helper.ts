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
 * Répartit le fonds d'une période entre les versements d'un même membre : il
 * est pris en premier, sans jamais dépasser le dû. Les versements validés
 * passent avant ceux en attente, puis les plus anciens d'abord.
 *
 * Le résultat dépend seulement des versements présents, pas de l'ordre des
 * rejets, suppressions ou modifications. `fundDue` est figé à la création : un
 * versement d'avant l'activation (0) n'est jamais modifié.
 *
 * Renvoie les versements dont la part a changé.
 */
export function distributeFund(periodDeposits: Deposit[]): Deposit[] {
  const counts = (deposit: Deposit) => deposit.status !== StatusDeposit.REJECTED;
  const rank = (deposit: Deposit) =>
    deposit.status === StatusDeposit.APPROVED ? 0 : 1;
  let withheld = periodDeposits
    .filter((deposit) => counts(deposit) && isFundDeposit(deposit))
    .reduce((total, deposit) => total + deposit.amount, 0);

  return periodDeposits
    .filter((deposit) => deposit.fundDue > 0)
    .sort((a, b) => rank(a) - rank(b) || a.id - b.id)
    .filter((deposit) => {
      const missing = Math.max(0, deposit.fundDue - withheld);
      const share =
        counts(deposit) && isContribution(deposit)
          ? roundToCents(Math.min(deposit.amount, missing))
          : 0;
      withheld += share;
      const changed = share !== deposit.fundAmount;
      deposit.fundAmount = share;
      return changed;
    });
}
