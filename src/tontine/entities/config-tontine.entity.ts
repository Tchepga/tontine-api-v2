import { Column, Entity, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import { RateMap } from './rate-map.entity';
import { SystemType } from '../enum/system-type';
import { PartOrder } from './part-order.entity';

@Entity({ name: 'config_tontine' })
export class ConfigTontine {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ default: 1 })
  defaultLoanRate: number;

  @Column({ nullable: true, default: 30 })
  defaultLoanDuration: number;

  @Column({ default: 'MONTHLY' })
  loopPeriod: 'DAILY' | 'WEEKLY' | 'MONTHLY';

  @Column({ default: 100 })
  minLoanAmount: number;

  @Column({ default: 1 })
  countPersonPerMovement: number;

  @Column({ default: 'ROTATIVE' })
  movementType: 'ROTATIVE' | 'CUMULATIVE';

  @Column({ default: 12 })
  countMaxMember: number;

  @Column({ type: 'enum', enum: SystemType, default: SystemType.AUCTION })
  systemType: SystemType;

  /** Cotisation d'une part pour une période, sans le fonds. */
  @Column({ type: 'double', nullable: true })
  contributionPerShare: number | null;

  @Column({ default: false })
  fundEnabled: boolean;

  /** Fonds d'une part pour une période, retenu sur les cotisations. */
  @Column({ type: 'double', nullable: true })
  fundPerShare: number | null;

  /** Rappels programmés par l'application, sur le téléphone de chaque membre. */
  @Column({ default: true })
  reminderMissingDepositsEnabled: boolean;

  @Column({ default: 3 })
  reminderDaysBefore: number;

  /** Enregistrement des remises du pot. À activer par chaque tontine. */
  @Column({ default: false })
  potDistributionEnabled: boolean;

  /** Défis d'épargne du groupe. À activer par chaque tontine. */
  @Column({ default: false })
  savingsChallengeEnabled: boolean;

  @OneToMany(() => RateMap, (rateMap) => rateMap.configTontine, {
    cascade: true,
  })
  rateMaps: RateMap[];

  @OneToMany(() => PartOrder, partOrder => partOrder.config, { eager: true, cascade: true })
  partOrders: PartOrder[];
}
