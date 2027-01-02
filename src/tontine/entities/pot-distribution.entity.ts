import { Member } from 'src/member/entities/member.entity';
import { RemovableEntity } from 'src/shared/utilities/removable.entity';
import { Column, Entity, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { CashFlow } from './cashflow.entity';

/** Pot remis à un membre. Son montant est retiré du solde de la caisse. */
@Entity()
export class PotDistribution extends RemovableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'double' })
  amount: number;

  @Column()
  currency: string;

  /** Date de passage : elle désigne la période du pot. */
  @Column({ type: 'datetime' })
  period: Date;

  @Column({ type: 'datetime' })
  distributedAt: Date;

  /** Date à laquelle le bénéficiaire a confirmé la réception. */
  @Column({ type: 'datetime', nullable: true })
  confirmedAt: Date | null;

  @Column({ type: 'varchar', nullable: true })
  notes: string | null;

  @ManyToOne(() => Member, { nullable: false })
  recipient: Member;

  @ManyToOne(() => Member, { nullable: true })
  distributedBy: Member | null;

  @ManyToOne(() => CashFlow, { nullable: false })
  cashFlow: CashFlow;
}
