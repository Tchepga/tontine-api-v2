import {
  Column,
  Entity,
  ManyToOne,
  ManyToMany,
  JoinTable,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EventType } from '../enum/event-type';
import { Member } from 'src/member/entities/member.entity';
import { RemovableEntity } from 'src/shared/utilities/removable.entity';
import { Tontine } from 'src/tontine/entities/tontine.entity';

@Entity()
export class Event extends RemovableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  title: string;

  @Column()
  type: EventType;

  @Column()
  description: string;

  @Column()
  startDate: Date;

  @Column({ nullable: true })
  endDate: Date;

  @ManyToMany(() => Member)
  @JoinTable()
  participants: Member[];

  @ManyToOne(() => Member, (member) => member.events)
  author: Member;

  @ManyToOne(() => Tontine, (tontine) => tontine.events)
  tontine: Tontine;
}
