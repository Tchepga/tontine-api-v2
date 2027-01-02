import { SavingsChallenge } from '../entities/savings-challenge.entity';

type Calendar = Pick<SavingsChallenge, 'startDate' | 'rhythm'>;

/**
 * Premier jour d'une étape, à minuit UTC. En mensuel, un départ le 31 tombe le
 * dernier jour des mois plus courts. Même calcul dans l'application.
 */
export function stepStart({ startDate, rhythm }: Calendar, step: number): Date {
  const [year, month, day] = startDate.split('-').map(Number);
  if (rhythm === 'WEEKLY') {
    return new Date(Date.UTC(year, month - 1, day + 7 * (step - 1)));
  }
  const target = month - 1 + step - 1;
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, target, Math.min(day, lastDay)));
}
