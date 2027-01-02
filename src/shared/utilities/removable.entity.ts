import { Column, DeleteDateColumn } from 'typeorm';

/**
 * Élément supprimé dans l'application mais gardé en base pour l'audit. TypeORM
 * l'écarte de toutes ses lectures ; une requête SQL écrite à la main doit
 * ajouter `deletedAt IS NULL`.
 */
export abstract class RemovableEntity {
  @DeleteDateColumn({ type: 'datetime', nullable: true })
  deletedAt: Date | null;

  /** Membre qui a supprimé. Un simple numéro, pour éviter un import croisé. */
  @Column({ type: 'int', nullable: true })
  deletedById: number | null;
}

/** À passer à `repository.update` à la place de `remove` ou `delete`. */
export function removedBy(memberId: number | undefined) {
  return { deletedAt: new Date(), deletedById: memberId ?? null };
}
