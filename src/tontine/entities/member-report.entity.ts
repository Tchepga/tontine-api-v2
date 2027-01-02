import { Member } from 'src/member/entities/member.entity';
import { Column, Entity, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { ReportReason } from '../enum/report-reason';
import { Tontine } from './tontine.entity';

/**
 * Signalement d'un membre, lu par le bureau de la tontine. Il n'est jamais
 * effacé : on le retire, avec la date et l'auteur du retrait. Si le partage est
 * activé, il avertit aussi les autres tontines (voir le service).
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

  /** Sanction d'origine. Sans clé étrangère : une sanction peut être effacée. */
  @Column({ type: 'int', nullable: true })
  sanctionId: number | null;

  @Column({ type: 'datetime' })
  createdAt: Date;

  @Column({ type: 'datetime', nullable: true })
  withdrawnAt: Date | null;

  /**
   * Date à partir de laquelle il compte dans l'avertissement aux autres tontines. Vide si le
   * membre n'a pas été informé de ce partage : il n'est alors jamais partagé.
   */
  @Column({ type: 'datetime', nullable: true })
  shareFrom: Date | null;

  /** Une contestation suspend le partage jusqu'à la décision du bureau. */
  @Column({ type: 'datetime', nullable: true })
  contestedAt: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  contestation: string | null;

  @Column({ type: 'datetime', nullable: true })
  maintainedAt: Date | null;

  /** Recours auprès de Thoua : suspend le partage jusqu'à sa décision. */
  @Column({ type: 'datetime', nullable: true })
  appealedAt: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  appeal: string | null;

  @Column({ type: 'datetime', nullable: true })
  appealRejectedAt: Date | null;

  @ManyToOne(() => Tontine, { nullable: false })
  tontine: Tontine;

  @ManyToOne(() => Member, { nullable: false })
  member: Member;

  @ManyToOne(() => Member, { nullable: false })
  author: Member;

  @ManyToOne(() => Member, { nullable: true })
  withdrawnBy: Member | null;

  @ManyToOne(() => Member, { nullable: true })
  maintainedBy: Member | null;
}
