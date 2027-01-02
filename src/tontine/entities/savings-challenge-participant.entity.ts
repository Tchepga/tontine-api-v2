import {
  Entity,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Member } from 'src/member/entities/member.entity';
import { SavingsChallengeStep } from './savings-challenge-step.entity';
import { SavingsChallenge } from './savings-challenge.entity';

/** Membre qui a choisi de participer : son avancée est visible du groupe. */
@Entity({ name: 'savings_challenge_participant' })
@Unique('UQ_savings_participant', ['challenge', 'member'])
export class SavingsChallengeParticipant {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => SavingsChallenge, (c) => c.participants, { nullable: false })
  challenge: SavingsChallenge;

  @ManyToOne(() => Member, { nullable: false })
  member: Member;

  @OneToMany(() => SavingsChallengeStep, (s) => s.participant)
  steps: SavingsChallengeStep[];
}
