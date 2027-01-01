import { Tontine } from '../entities/tontine.entity';

export function isMemberOfTontine(tontine: Tontine, username: string): boolean {
  // Une tontine désactivée n'est plus accessible à ses membres.
  if (tontine?.isActive === false) return false;
  return !!tontine?.members?.find((m) => m.user.username === username);
}
