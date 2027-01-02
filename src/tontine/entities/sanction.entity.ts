import { Member } from 'src/member/entities/member.entity';
import { RemovableEntity } from 'src/shared/utilities/removable.entity';
import {
  Column,
  Entity,
  JoinTable,
  ManyToMany,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tontine } from './tontine.entity';

@Entity()
export class Sanction extends RemovableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  type: string;

  @Column()
  description: string;

  @Column({ nullable: true })
  startDate: Date;

  @Column({ nullable: true })
  endDate: Date;

  @ManyToMany(() => Member, (member) => member.sanctions)
  @JoinTable({
    // Table créée par la migration InitialSchema.
    name: 'member_sanctions_sanction',
    joinColumn: { name: 'sanctionId' },
    inverseJoinColumn: { name: 'memberId' },
  })
  sanctionedMembers: Member[];

  @ManyToOne(() => Tontine, (tontine) => tontine.sanctions)
  tontine: Tontine;
}
