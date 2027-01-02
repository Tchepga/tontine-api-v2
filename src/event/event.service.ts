import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import { Event } from './entities/event.entity';
import { DataSource } from 'typeorm';
import { removedBy } from 'src/shared/utilities/removable.entity';
import { Member } from 'src/member/entities/member.entity';
import { Tontine } from 'src/tontine/entities/tontine.entity';
import { User } from 'src/authentification/entities/user.entity';
import { NotificationService } from 'src/notification/notification.service';
import { Action } from 'src/notification/utility/message-notification';
import { TypeNotification } from 'src/notification/enum/type-notification';
import { isMemberOfTontine } from 'src/tontine/utilities/service.helper';
import { TontineService } from 'src/tontine/tontine.service';

@Injectable()
export class EventService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly notificationService: NotificationService,
    private readonly tontineService: TontineService,
  ) { }

  async create(createEventDto: CreateEventDto, user: User) {
    const {
      tontineId,
      title,
      type,
      description,
      startDate,
      endDate,
      participants,
    } = createEventDto;

    await this.tontineService.assertTontineWritable(tontineId);

    const tontine = await this.dataSource
      .getRepository(Tontine)
      .findOne({
        where: { id: tontineId },
        relations: ['members', 'members.user'],
      });
    if (!tontine) {
      throw new BadRequestException('Tontine not found');
    }

    if (!isMemberOfTontine(tontine, user.username)) {
      throw new ForbiddenException(
        "Vous n'êtes pas membre de cette tontine.",
      );
    }

    const author = await this.dataSource
      .getRepository(Member)
      .findOne({ where: { user: { username: user.username } } });
    if (!author) {
      throw new BadRequestException('Author not found');
    }

    const event = new Event();
    event.author = author;
    event.title = title;
    event.type = type;
    event.description = description;
    event.startDate = startDate;
    event.participants = [];
    if (endDate) {
      event.endDate = endDate;
    }
    if (participants) {
      const memberIds = new Set(tontine.members.map((member) => member.id));
      for (const id of participants) {
        // Seuls les membres de la tontine peuvent participer.
        if (!memberIds.has(id)) {
          throw new BadRequestException(
            "Un participant n'est pas membre de cette tontine.",
          );
        }
      }
      event.participants = tontine.members.filter((member) =>
        participants.includes(member.id),
      );
    }
    event.tontine = tontine;

    const eventSaved = await this.dataSource.getRepository(Event).save(event);

    this.notificationService.create({
      action: Action.CREATE,
      tontineId,
      eventId: eventSaved.id,
      type: TypeNotification.EVENT
    },
      user
    );

    return eventSaved;
  }

  async findAll(tontineId: number, username: string) {
    const tontine = await this.dataSource
      .getRepository(Tontine)
      .findOne({
        where: { id: tontineId },
        relations: ['members', 'members.user'],
      });
    if (!tontine) {
      throw new BadRequestException('Tontine not found');
    }

    if (!isMemberOfTontine(tontine, username)) {
      throw new ForbiddenException(
        "Vous n'êtes pas membre de cette tontine.",
      );
    }
    return this.dataSource.getRepository(Event).find({
      where: { tontine: { id: tontineId } },
      relations: ['author', 'author.user', 'participants'],
    });
  }

  async findOne(id: number, username?: string) {
    const event = await this.dataSource.getRepository(Event).findOne({
      where: { id },
      relations: ['author', 'author.user', 'participants', 'tontine', 'tontine.members', 'tontine.members.user'],
    });

    if (event && username) {
      if (!isMemberOfTontine(event.tontine, username)) {
        throw new ForbiddenException(
          "Vous n'êtes pas membre de cette tontine.",
        );
      }
    }

    return event;
  }

  async update(id: number, updateEventDto: UpdateEventDto, user: User) {
    const event = await this.findOne(id, user.username);
    if (!event) {
      throw new BadRequestException('Event not found');
    }

    await this.tontineService.assertTontineWritable(event.tontine.id);

    const isOwnerOfEvent = event.author.user.username == user.username;
    if (!isOwnerOfEvent) {
      throw new BadRequestException('You are not the owner of this event');
    }

    const { title, type, description, startDate, endDate } = updateEventDto;
    if (!title && !type && !description && !startDate && !endDate) {
      throw new BadRequestException('No data provided');
    }

    if (title) {
      event.title = title;
    }
    if (type) {
      event.type = type;
    }
    if (description) {
      event.description = description;
    }
    if (startDate) {
      event.startDate = startDate;
    }
    if (endDate) {
      event.endDate = endDate;
    }

    return this.dataSource.getRepository(Event).save(event);
  }

  async remove(id: number, user: User) {
    const event = await this.findOne(id, user.username);
    if (!event) {
      throw new BadRequestException('Event not found');
    }

    await this.tontineService.assertTontineWritable(event.tontine.id);
    const isOwnerOfEvent = event.author.user.username == user.username;
    if (!isOwnerOfEvent) {
      throw new BadRequestException('You are not the owner of this event');
    }
    // Seul l'auteur arrive jusqu'ici.
    await this.dataSource
      .getRepository(Event)
      .update(id, removedBy(event.author.id));
    return { id };
  }

  async addParticipant(eventId: number, memberId: number, username: string) {
    const event = await this.findOne(eventId, username);
    if (!event) {
      throw new BadRequestException('Event not found');
    }

    await this.tontineService.assertTontineWritable(event.tontine.id);

    const member = event.tontine.members.find((m) => m.id === memberId);
    if (!member) {
      throw new BadRequestException(
        "Un participant n'est pas membre de cette tontine.",
      );
    }

    event.participants.push(member);
    return this.dataSource.getRepository(Event).save(event);
  }

  async removeParticipant(eventId: number, memberId: number, username: string) {
    const event = await this.findOne(eventId, username);
    if (!event) {
      throw new BadRequestException('Event not found');
    }

    await this.tontineService.assertTontineWritable(event.tontine.id);

    const member = await this.dataSource
      .getRepository(Member)
      .findOne({ where: { id: memberId } });
    if (!member) {
      throw new BadRequestException('Member not found');
    }

    event.participants = event.participants.filter((p) => p.id !== memberId);
    return this.dataSource.getRepository(Event).save(event);
  }
}
