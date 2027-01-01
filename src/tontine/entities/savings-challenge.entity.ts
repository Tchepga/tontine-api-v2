import {
  Column,
  Entity,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Member } from 'src/member/entities/member.entity';
import { SavingsChallengeParticipant } from './savings-challenge-participant.entity';
import { Tontine } from './tontine.entity';

export type SavingsRhythm = 'WEEKLY' | 'MONTHLY';

/**
 * Défi d'épargne du groupe. Chacun garde son argent et coche ses étapes : rien
 * n'entre dans la caisse de la tontine ni dans son solde.
 */
@Entity({ name: 'savings_challenge' })
export class SavingsChallenge {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 80 })
  title: string;

  /** Montant de la première étape. */
  @Column({ type: 'double' })
  firstAmount: number;

  /** Ajouté à chaque étape. Zéro : le montant reste le même. */
  @Column({ type: 'double' })
  increment: number;

  @Column({ type: 'int' })
  stepCount: number;

  @Column({ type: 'varchar', length: 10 })
  rhythm: SavingsRhythm;

  /** Jour sans heure, AAAA-MM-JJ. */
  @Column({ type: 'date' })
  startDate: string;

  @Column()
  currency: string;

  @Column({ type: 'datetime' })
  createdAt: Date;

  /** Arrêté par le bureau : plus rien ne se coche, l'avancée reste visible. */
  @Column({ type: 'datetime', nullable: true })
  stoppedAt: Date | null;

  @ManyToOne(() => Tontine, { nullable: false })
  tontine: Tontine;

  @ManyToOne(() => Member, { nullable: false })
  createdBy: Member;

  @OneToMany(() => SavingsChallengeParticipant, (p) => p.challenge)
  participants: SavingsChallengeParticipant[];
}
