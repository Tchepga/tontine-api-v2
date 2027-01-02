import { Member } from 'src/member/entities/member.entity';
import { RemovableEntity } from 'src/shared/utilities/removable.entity';
import { PrimaryGeneratedColumn, Column, ManyToOne, Entity } from 'typeorm';
import { Tontine } from './tontine.entity';

@Entity()
export class RapportMeeting extends RemovableEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  title: string;

  @Column({ type: 'text' })
  content: string;

  @ManyToOne(() => Member, (member) => member.rapport)
  author: Member;

  @ManyToOne(() => Tontine, (tontine) => tontine.rapports)
  tontine: Tontine;

  @Column()
  createdAt: Date;

  @Column({ nullable: true })
  updatedAt: Date;

  @Column({ nullable: true })
  attachmentFilename: string;
}
