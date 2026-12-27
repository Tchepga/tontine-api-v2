import { Column, Entity, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import { Deposit } from './deposit.entity';

@Entity()
export class CashFlow {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'double' })
  amount: number;

  /** Solde reporté d'une tontine clôturée, à ajouter aux versements validés. */
  @Column({ type: 'double', default: 0 })
  openingBalance: number;

  @Column({ default: 'EUR' })
  currency: string;

  @Column({ type: 'double' })
  dividendes: number;

  @OneToMany(() => Deposit, (deposit) => deposit.cashFlow)
  deposits: Deposit[];
}
