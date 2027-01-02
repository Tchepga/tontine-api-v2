import { Member } from 'src/member/entities/member.entity';
import { Column, Entity, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Tontine } from './tontine.entity';

/** Trace : quel président a vérifié quel profil avant un ajout. */
@Entity()
export class MemberWarningCheck {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'datetime' })
  createdAt: Date;

  @ManyToOne(() => Tontine, { nullable: false })
  tontine: Tontine;

  @ManyToOne(() => Member, { nullable: false })
  viewer: Member;

  /** Vide si le compte demandé n'existe pas. */
  @ManyToOne(() => Member, { nullable: true })
  member: Member | null;
}
