import { Member } from 'src/member/entities/member.entity';
import { RemovableEntity } from 'src/shared/utilities/removable.entity';
import { Column, Entity, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { StatusDeposit } from '../enum/status-deposit';
import { CashFlow } from './cashflow.entity';

@Entity()
export class Deposit extends RemovableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'double' })
  amount: number;

  /** Fonds dû pour la période, figé à la création du versement. */
  @Column({ type: 'double', default: 0 })
  fundDue: number;

  /** Part de `amount` qui va au fonds, calculée par le serveur. */
  @Column({ type: 'double', default: 0 })
  fundAmount: number;

  @ManyToOne(() => Member, (member) => member.deposits)
  author: Member;

  @Column({ default: 'FCFA' })
  currency: string;

  @Column()
  status: StatusDeposit;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  creationDate: Date;

  @Column({ nullable: true })
  reasons: string;

  @ManyToOne(() => CashFlow, (cashFlow) => cashFlow.deposits)
  cashFlow: CashFlow;
}
