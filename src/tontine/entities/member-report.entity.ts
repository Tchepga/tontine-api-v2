import { Member } from 'src/member/entities/member.entity';
import { Column, Entity, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { ReportReason } from '../enum/report-reason';
import { Tontine } from './tontine.entity';

/**
 * Signalement d'un membre, visible du bureau de la tontine seulement. Il n'est
 * jamais effacé : on le retire, avec la date et l'auteur du retrait.
 */
@Entity()
export class MemberReport {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 20 })
  reason: ReportReason;

  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string | null;

  /** Vrai si le signalement accompagne l'exclusion du membre. */
  @Column({ default: false })
  excluded: boolean;

  @Column({ type: 'datetime' })
  createdAt: Date;

  @Column({ type: 'datetime', nullable: true })
  withdrawnAt: Date | null;

  @ManyToOne(() => Tontine, { nullable: false })
  tontine: Tontine;

  @ManyToOne(() => Member, { nullable: false })
  member: Member;

  @ManyToOne(() => Member, { nullable: false })
  author: Member;

  @ManyToOne(() => Member, { nullable: true })
  withdrawnBy: Member | null;
}
