import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthentificationService } from 'src/authentification/authentification.service';
import { LoginDto } from 'src/authentification/dto/login-dto';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { MailService } from 'src/mail/mail.service';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { User } from 'src/authentification/entities/user.entity';
import { Notification } from 'src/notification/entities/notification.entity';
import { MemberRole } from 'src/tontine/entities/member-role.entity';
import { SavingsChallengeParticipant } from 'src/tontine/entities/savings-challenge-participant.entity';
import { MemberReport } from 'src/tontine/entities/member-report.entity';
import { Tontine } from 'src/tontine/entities/tontine.entity';
import { DataSource, EntityManager, IsNull, Not } from 'typeorm';
import {
  CreateMemberDto,
  createToMemberDtoToMember,
} from './dto/create-member.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { Member } from './entities/member.entity';
import { environment } from 'src/shared/config';
import { validateEmail } from 'src/shared/utilities/custom-validator';
import {
  buildUsername,
  generateUniqueUsername,
} from 'src/shared/utilities/username-generator';

const DELETED_FIRSTNAME = 'Ancien';
const DELETED_LASTNAME = 'membre';

/** Qui reprend la présidence quand le seul président supprime son compte. */
const SUCCESSION_ORDER = [
  Role.VICE_PRESIDENT,
  Role.ACCOUNT_MANAGER,
  Role.SECRETARY,
  Role.OFFICE_MANAGER,
];

@Injectable()
export class MemberService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly authentificationService: AuthentificationService,
    private readonly mailService: MailService,
  ) {}

  async create(createMemberDto: CreateMemberDto) {
    this.sanitizeCreateMemberDto(createMemberDto);

    if (!createMemberDto.firstname || !createMemberDto.lastname) {
      throw new BadRequestException('Le prénom et le nom sont requis');
    }

    const member = createToMemberDtoToMember(createMemberDto);

    this.validatePassword(createMemberDto);

    const username = await generateUniqueUsername(
      createMemberDto.firstname,
      createMemberDto.lastname,
      async (candidate) => {
        const user = await this.authentificationService.findByUsername(
          candidate,
        );
        return !!user;
      },
    );
    const loginDto = {
      username,
      password: createMemberDto.password,
      role: createMemberDto?.roles?.[0] ?? Role.TONTINARD,
    } as LoginDto;

    const user = await this.authentificationService.register(loginDto);
    member.user = user;

    const saved = await this.dataSource.getRepository(Member).save(member);

    const isPresident = createMemberDto.roles?.includes(Role.PRESIDENT) ?? false;
    let emailSent = false;
    if (
      isPresident &&
      createMemberDto.email &&
      validateEmail(createMemberDto.email)
    ) {
      emailSent = await this.mailService.sendRegistrationWelcomeEmail({
        to: createMemberDto.email,
        firstname: createMemberDto.firstname,
        lastname: createMemberDto.lastname,
        username,
      });
    }

    return Object.assign(saved, { emailSent, username });
  }

  findAll() {
    return this.dataSource.getRepository(Member).find();
  }

  async findOne(id: number) {
    const member = await this.dataSource
      .getRepository(Member)
      .findOne({ where: { id } });
    if (member) {
      return member;
    } else {
      throw new NotFoundException(`Member with id ${id} not found`);
    }
  }

  buildUsernameForMember(firstname: string, lastname: string): string {
    return buildUsername(firstname, lastname);
  }

  async findByUsername(username: string): Promise<Member | null> {
    const user = await this.authentificationService.findByUsername(username);
    if (!user) {
      return null;
    }
    return this.dataSource
      .getRepository(Member)
      .createQueryBuilder('member')
      .innerJoinAndSelect('member.user', 'user', 'user.username = :username', {
        username: user.username,
      })
      .getOne();
  }

  async update(id: number, updateMemberDto: UpdateMemberDto) {
    const member = await this.dataSource
      .getRepository(Member)
      .findOne({ where: { id } });
    const { firstname, lastname, email, phone, country } = updateMemberDto;
    if (member) {
      member.firstname = firstname ?? member.firstname;
      member.lastname = lastname ?? member.lastname;
      member.email = email ?? member.email;
      member.phone = phone ?? member.phone;
      member.country = country ?? member.country;
      return this.dataSource.getRepository(Member).save(member);
    } else {
      throw new NotFoundException(`Member with id ${id} not found`);
    }
  }

  async remove(id: number): Promise<void> {
    const member = await this.dataSource
      .getRepository(Member)
      .findOne({ where: { id } });
    if (member) {
      member.isActive = false;
      await this.dataSource.getRepository(Member).save(member);
    } else {
      throw new NotFoundException(`Member with id ${id} not found`);
    }
  }

  async assertBelongsToTontine(memberId: number, tontineId: number) {
    const tontine = await this.dataSource.getRepository(Tontine).findOne({
      where: { id: tontineId, members: { id: memberId } },
    });
    if (!tontine) {
      throw new NotFoundException(
        "Ce membre n'appartient pas à cette tontine.",
      );
    }
  }

  /**
   * Supprime définitivement le compte : identifiants, coordonnées, rôles et
   * notifications sont effacés. Les cotisations et prêts restent, rattachés à
   * « Ancien membre », car ils font partie des comptes communs de la tontine.
   */
  async deleteAccount(
    username: string,
    password: string,
  ): Promise<{ success: true }> {
    await this.authentificationService.assertPassword(username, password);
    const unusablePassword = await bcrypt.hash(
      randomBytes(32).toString('hex'),
      10,
    );

    await this.dataSource.transaction(async (manager) => {
      const roles = await manager.find(MemberRole, {
        where: { user: { username } },
        relations: ['tontine'],
      });
      for (const { role, tontine } of roles) {
        if (role === Role.PRESIDENT && tontine) {
          await this.ensureOtherPresident(manager, tontine.id, username);
        }
      }
      if (roles.length > 0) {
        await manager.remove(roles);
      }

      const member = await manager.findOne(Member, {
        where: { user: { username } },
      });
      if (member) {
        // Un utilisateur technique, sans accès possible, évite les membres
        // sans `user` que l'API et l'application ne savent pas afficher.
        member.user = await manager.save(User, {
          username: `ancien-membre-${member.id}`,
          password: unusablePassword,
          roles: [Role.TONTINARD],
          mustChangePassword: false,
        });
        member.firstname = DELETED_FIRSTNAME;
        member.lastname = DELETED_LASTNAME;
        member.email = null;
        member.avatar = null;
        member.phone = '';
        member.country = '';
        member.isActive = false;
        await manager.save(member);
        await manager.delete(Notification, { target: { id: member.id } });
        // Son épargne personnelle, étapes comprises.
        await manager.delete(SavingsChallengeParticipant, {
          member: { id: member.id },
        });
        // Le texte libre peut nommer la personne ; motif et date restent.
        await manager.update(
          MemberReport,
          { member: { id: member.id } },
          { description: null, contestation: null, appeal: null },
        );
        await this.anonymizeClosureSnapshots(manager, member.id);
      }

      await manager.delete(User, { username });
    });

    return { success: true };
  }

  private async ensureOtherPresident(
    manager: EntityManager,
    tontineId: number,
    leavingUsername: string,
  ): Promise<void> {
    const others = await manager.find(MemberRole, {
      where: {
        tontine: { id: tontineId },
        user: { username: Not(leavingUsername) },
      },
      relations: ['user', 'tontine'],
      order: { id: 'ASC' },
    });
    if (others.some(({ role }) => role === Role.PRESIDENT)) {
      return;
    }

    const heir =
      SUCCESSION_ORDER.map((role) => others.find((o) => o.role === role)).find(
        Boolean,
      ) ?? others[0];
    // Certains anciens membres n'ont pas de rôle enregistré.
    const user =
      heir?.user ??
      (
        await manager.findOne(Member, {
          where: {
            tontines: { id: tontineId },
            isActive: true,
            user: { username: Not(leavingUsername) },
          },
          relations: ['user'],
          order: { id: 'ASC' },
        })
      )?.user;
    if (!user) {
      return;
    }
    await manager.save(MemberRole, {
      user,
      tontine: { id: tontineId },
      role: Role.PRESIDENT,
    });
  }

  /** Les récapitulatifs de clôture conservent une copie du nom des membres. */
  private async anonymizeClosureSnapshots(
    manager: EntityManager,
    memberId: number,
  ): Promise<void> {
    const closed = await manager.find(Tontine, {
      select: { id: true, closureSnapshot: true },
      where: { closureSnapshot: Not(IsNull()) },
      loadEagerRelations: false,
    });
    for (const { id, closureSnapshot } of closed) {
      const share = closureSnapshot?.memberShares?.find(
        (s) => s.memberId === memberId,
      );
      if (share) {
        share.firstname = DELETED_FIRSTNAME;
        share.lastname = DELETED_LASTNAME;
        await manager.update(Tontine, id, { closureSnapshot } as any);
      }
    }
  }

  private sanitizeCreateMemberDto(createMemberDto: CreateMemberDto): void {
    createMemberDto.firstname = createMemberDto.firstname?.trim() ?? '';
    createMemberDto.lastname = createMemberDto.lastname?.trim() ?? '';
    if (createMemberDto.email) {
      createMemberDto.email = createMemberDto.email.trim();
    }
    if (createMemberDto.phone) {
      createMemberDto.phone = createMemberDto.phone.trim();
    }
  }

  private validatePassword(createMemberDto: CreateMemberDto) {
    if (!createMemberDto.password) {
      createMemberDto.password = environment.passwordConfig.defaultPassword;
    }
    const { minLength, maxLength } = environment.passwordConfig;
    if (createMemberDto.password.length < minLength) {
      throw new BadRequestException(
        `Password must be at least ${minLength} characters long`,
      );
    }
    if (createMemberDto.password.length > maxLength) {
      throw new BadRequestException(
        `Password must be less than ${maxLength} characters long`,
      );
    }
  }
}
