import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { SavingsChallengeParticipant } from './savings-challenge-participant.entity';

/** Étape cochée par un participant. La décocher supprime la ligne. */
@Entity({ name: 'savings_challenge_step' })
@Unique('UQ_savings_step', ['participant', 'step'])
export class SavingsChallengeStep {
  @PrimaryGeneratedColumn()
  id: number;

  /** De 1 à `stepCount`. */
  @Column({ type: 'int' })
  step: number;

  @Column({ type: 'datetime' })
  checkedAt: Date;

  @ManyToOne(() => SavingsChallengeParticipant, (p) => p.steps, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  participant: SavingsChallengeParticipant;
}
