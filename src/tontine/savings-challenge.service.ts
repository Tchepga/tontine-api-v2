import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { Member } from 'src/member/entities/member.entity';
import { CreateSavingsChallengeDto } from './dto/savings-challenge.dto';
import { SavingsChallengeParticipant } from './entities/savings-challenge-participant.entity';
import { SavingsChallengeStep } from './entities/savings-challenge-step.entity';
import { SavingsChallenge } from './entities/savings-challenge.entity';
import { Tontine } from './entities/tontine.entity';
import { TontineService } from './tontine.service';
import { stepStart } from './utilities/savings-challenge.helper';

/** Il est déjà demain dans certains pays : jusqu'à 14 h d'avance sur UTC. */
const MAX_TIMEZONE_AHEAD = 14 * 60 * 60 * 1000;

/** Défis d'épargne : du suivi seul, sans aucun lien avec la caisse. */
@Injectable()
export class SavingsChallengeService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tontineService: TontineService,
  ) {}

  /** Tous les défis, du plus récent au plus ancien, avec l'avancée de chacun. */
  async findAll(tontineId: number, username: string) {
    const tontine = await this.tontineService.assertIsMemberOfTontine(
      tontineId,
      username,
    );
    const challenges = await this.dataSource
      .getRepository(SavingsChallenge)
      .find({
        where: { tontine: { id: tontineId } },
        relations: [
          'participants',
          'participants.member',
          'participants.steps',
        ],
        order: { id: 'DESC' },
      });
    // Un membre parti n'est plus montré au groupe.
    const present = new Set(tontine.members.map((m) => m.id));
    return challenges.map((challenge) => {
      const { id, title, firstAmount, increment, stepCount } = challenge;
      const { rhythm, startDate, currency, stoppedAt } = challenge;
      return {
        id,
        title,
        firstAmount,
        increment,
        stepCount,
        rhythm,
        startDate,
        currency,
        stoppedAt,
        participants: challenge.participants
          .filter(({ member }) => present.has(member.id))
          .map(({ member, steps }) => ({
            member: {
              id: member.id,
              firstname: member.firstname,
              lastname: member.lastname,
            },
            steps: steps.map((s) => s.step).sort((a, b) => a - b),
          })),
      };
    });
  }

  /** Un seul défi à la fois. Le verrou évite deux créations simultanées. */
  async create(
    tontineId: number,
    dto: CreateSavingsChallengeDto,
    username: string,
  ) {
    const { tontine, member } = await this.assertCanWrite(tontineId, username);
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(Tontine).findOne({
        where: { id: tontineId },
        loadEagerRelations: false,
        lock: { mode: 'pessimistic_write' },
      });
      const repository = manager.getRepository(SavingsChallenge);
      const open = await repository.find({
        where: { tontine: { id: tontineId }, stoppedAt: IsNull() },
      });
      const now = Date.now();
      const latest = now + MAX_TIMEZONE_AHEAD;
      if (open.some((c) => stepStart(c, c.stepCount + 1).getTime() > latest)) {
        throw new ConflictException("Un défi d'épargne est déjà en cours.");
      }
      await repository.save({
        title: dto.title.trim(),
        firstAmount: dto.firstAmount,
        increment: dto.increment,
        stepCount: dto.stepCount,
        rhythm: dto.rhythm,
        startDate: dto.startDate,
        currency: tontine.cashFlow.currency,
        createdAt: new Date(now),
        stoppedAt: null,
        tontine: { id: tontineId },
        createdBy: { id: member.id },
      });
    });
    return this.findAll(tontineId, username);
  }

  /** L'avancée déjà cochée reste visible. */
  async stop(tontineId: number, challengeId: number, username: string) {
    await this.assertCanWrite(tontineId, username);
    await this.findOpen(tontineId, challengeId);
    await this.dataSource
      .getRepository(SavingsChallenge)
      .update(challengeId, { stoppedAt: new Date() });
    return this.findAll(tontineId, username);
  }

  /** Chacun décide pour lui-même : le groupe verra son avancée. */
  async join(tontineId: number, challengeId: number, username: string) {
    const { member } = await this.assertCanWrite(tontineId, username);
    await this.findOpen(tontineId, challengeId);
    await this.dataSource
      .createQueryBuilder()
      .insert()
      .into(SavingsChallengeParticipant)
      .values({ challenge: { id: challengeId }, member: { id: member.id } })
      .orIgnore()
      .updateEntity(false)
      .execute();
    return this.findAll(tontineId, username);
  }

  /** Efface aussi ses étapes cochées. Possible même si le défi est arrêté. */
  async leave(tontineId: number, challengeId: number, username: string) {
    const { member } = await this.assertCanWrite(tontineId, username, false);
    const participant = await this.findParticipant(
      tontineId,
      challengeId,
      member.id,
    );
    await this.dataSource
      .getRepository(SavingsChallengeParticipant)
      .delete(participant.id);
    return this.findAll(tontineId, username);
  }

  /** Coche ou décoche une étape de la personne connectée, jamais d'une autre. */
  async setStep(
    tontineId: number,
    challengeId: number,
    step: number,
    done: boolean,
    username: string,
  ) {
    const { member } = await this.assertCanWrite(tontineId, username);
    const challenge = await this.findOpen(tontineId, challengeId);
    if (step < 1 || step > challenge.stepCount) {
      throw new BadRequestException("Cette étape n'existe pas.");
    }
    if (
      done &&
      stepStart(challenge, step).getTime() > Date.now() + MAX_TIMEZONE_AHEAD
    ) {
      throw new BadRequestException("Cette étape n'a pas encore commencé.");
    }
    const participant = await this.findParticipant(
      tontineId,
      challengeId,
      member.id,
    );
    if (done) {
      await this.dataSource
        .createQueryBuilder()
        .insert()
        .into(SavingsChallengeStep)
        .values({ participant, step, checkedAt: new Date() })
        .orIgnore()
        .updateEntity(false)
        .execute();
    } else {
      await this.dataSource
        .getRepository(SavingsChallengeStep)
        .delete({ participant: { id: participant.id }, step });
    }
    return this.findAll(tontineId, username);
  }

  private async assertCanWrite(
    tontineId: number,
    username: string,
    mustBeEnabled = true,
  ): Promise<{ tontine: Tontine; member: Member }> {
    await this.tontineService.assertTontineWritable(tontineId);
    const tontine = await this.tontineService.assertIsMemberOfTontine(
      tontineId,
      username,
    );
    if (mustBeEnabled && !tontine.config.savingsChallengeEnabled) {
      throw new ForbiddenException("Les défis d'épargne ne sont pas activés.");
    }
    const member = tontine.members.find((m) => m.user?.username === username);
    return { tontine, member };
  }

  private async findOpen(
    tontineId: number,
    challengeId: number,
  ): Promise<SavingsChallenge> {
    const challenge = await this.dataSource
      .getRepository(SavingsChallenge)
      .findOne({
        where: {
          id: challengeId,
          tontine: { id: tontineId },
          stoppedAt: IsNull(),
        },
      });
    if (!challenge) {
      throw new NotFoundException('Défi introuvable ou arrêté.');
    }
    return challenge;
  }

  private async findParticipant(
    tontineId: number,
    challengeId: number,
    memberId: number,
  ): Promise<SavingsChallengeParticipant> {
    const participant = await this.dataSource
      .getRepository(SavingsChallengeParticipant)
      .findOne({
        where: {
          challenge: { id: challengeId, tontine: { id: tontineId } },
          member: { id: memberId },
        },
      });
    if (!participant) {
      throw new NotFoundException('Vous ne participez pas à ce défi.');
    }
    return participant;
  }
}
