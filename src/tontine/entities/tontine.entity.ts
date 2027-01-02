import { Loan } from 'src/loan/entities/loan.entity';
import { Member } from 'src/member/entities/member.entity';
import { BasicEntity } from 'src/shared/utilities/basic.entity';
import {
  Column,
  Entity,
  JoinColumn,
  JoinTable,
  ManyToMany,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { CashFlow } from './cashflow.entity';
import { ConfigTontine } from './config-tontine.entity';
import { Event } from 'src/event/entities/event.entity';
import { RapportMeeting } from './rapport-meeting.entity';
import { Sanction } from './sanction.entity';
import { MemberRole } from './member-role.entity';
import { Notification } from 'src/notification/entities/notification.entity';
import { TontineStatus } from '../enum/tontine-status';
import { OpeningHistoryDto } from '../dto/opening-history.dto';
import { ClosureSnapshot } from '../types/closure-snapshot';

@Entity()
export class Tontine extends BasicEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  title: string;

  @Column({ nullable: true })
  legacy: string;

  @ManyToMany(() => Member, (member) => member.tontines, { eager: true })
  @JoinTable({ name: 'tontine_members_member' })
  members: Member[];

  @OneToOne(() => ConfigTontine)
  @JoinColumn()
  config: ConfigTontine;

  @OneToOne(() => CashFlow)
  @JoinColumn()
  cashFlow: CashFlow;

  @OneToMany(() => Loan, (loan) => loan.tontine)
  loans: Loan[];

  @OneToMany(() => Event, (event) => event.tontine)
  events: Event[];

  @OneToMany(() => RapportMeeting, (rapport) => rapport.tontine)
  rapports: RapportMeeting[];

  @OneToMany(() => Sanction, (sanction) => sanction.tontine)
  sanctions: Sanction[];

  @OneToMany(() => MemberRole, (memberRole) => memberRole.tontine)
  memberRoles: MemberRole[];

  @Column({ default: false })
  isSelected: boolean;

  @Column({
    type: 'varchar',
    length: 20,
    default: TontineStatus.ACTIVE,
  })
  status: TontineStatus;

  @Column({ nullable: true })
  parentTontineId: number;

  @ManyToOne(() => Tontine, { nullable: true })
  @JoinColumn({ name: 'parentTontineId' })
  parentTontine: Tontine;

  @Column({ type: 'datetime', nullable: true })
  closedAt: Date;

  @Column({ type: 'json', nullable: true })
  closureSnapshot: ClosureSnapshot;

  /** Ce qui a été rendu avant le départ, pour mémoire. */
  @Column({ type: 'json', nullable: true })
  openingHistory: OpeningHistoryDto | null;

  @Column({ type: 'datetime', nullable: true })
  deactivatedAt: Date;

  @ManyToOne(() => Member, { nullable: true })
  @JoinColumn({ name: 'deactivatedById' })
  deactivatedBy: Member;

  @OneToMany(() => Notification, (notification) => notification.tontine)
  notifications: Notification[];
}
