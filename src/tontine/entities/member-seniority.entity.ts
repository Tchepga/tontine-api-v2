import { Member } from 'src/member/entities/member.entity';
import { Column, Entity, ManyToOne, PrimaryColumn } from 'typeorm';
import { Tontine } from './tontine.entity';

/**
 * Ancienneté et argent de départ d'un membre. Dès qu'une tontine en a, les
 * gains sont partagés selon l'argent en caisse et l'ancienneté.
 */
@Entity()
export class MemberSeniority {
  @PrimaryColumn()
  tontineId: number;

  @PrimaryColumn()
  memberId: number;

  @Column({ type: 'int', default: 1 })
  years: number;

  /** Argent du membre déjà en caisse au début de la tontine. */
  @Column({ type: 'double', default: 0 })
  openingCapital: number;

  @ManyToOne(() => Tontine, { onDelete: 'CASCADE' })
  tontine: Tontine;

  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  member: Member;
}
