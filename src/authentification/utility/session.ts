import { Member } from 'src/member/entities/member.entity';
import { DataSource } from 'typeorm';
import { User } from '../entities/user.entity';

export interface TokenPayload {
  username?: string;
  /** Absent des jetons émis avant son ajout, qui expirent d'eux-mêmes. */
  memberId?: number;
}

/**
 * Un jeton cesse d'être valable dès que son compte est supprimé, même si une
 * autre personne s'inscrit ensuite avec le même nom d'utilisateur.
 */
export async function isTokenAccountActive(
  dataSource: DataSource,
  { username, memberId }: TokenPayload,
): Promise<boolean> {
  if (!username) {
    return false;
  }
  if (memberId !== undefined) {
    return dataSource
      .getRepository(Member)
      .exists({ where: { id: memberId, user: { username } } });
  }
  return dataSource.getRepository(User).exists({ where: { username } });
}
