import { BadRequestException, Injectable } from '@nestjs/common';
import { Member } from 'src/member/entities/member.entity';
import { Tontine } from 'src/tontine/entities/tontine.entity';
import { DataSource } from 'typeorm';
import { CreateLoanDto } from './dto/create-loan.dto';
import { UpdateLoanDto } from './dto/update-loan.dto';
import { Loan } from './entities/loan.entity';
import { StatusLoan } from './enum/status-loan';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { User } from 'src/authentification/entities/user.entity';
import { Action } from 'src/notification/utility/message-notification';
import { NotificationService } from 'src/notification/notification.service';
import { TypeNotification } from 'src/notification/enum/type-notification';
import { TontineService } from 'src/tontine/tontine.service';

@Injectable()
export class LoanService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly notificationService: NotificationService,
    private readonly tontineService: TontineService,
  ) { }

  async create(createLoanDto: CreateLoanDto, user: User) {
    const { amount, currency, tontineId } = createLoanDto;
    await this.tontineService.assertTontineWritable(tontineId);
    const tontine = await this.dataSource
      .getRepository(Tontine)
      .findOne({ where: { id: tontineId }, relations: ['config'] });
    if (!tontine) {
      throw new BadRequestException('Tontine not found');
    }

    const author = await this.dataSource.getRepository(Member).findOne({
      where: { user: { username: user.username } },
    });
    if (!author) {
      throw new BadRequestException('Member not found');
    }

    const config = tontine.config;

    const loan = new Loan();
    loan.amount = amount;
    loan.currency = currency;
    loan.author = author;
    loan.createdAt = new Date();
    loan.status = StatusLoan.PENDING;
    loan.redemptionDate = createLoanDto.redemptionDate;
    loan.interestRate = config.defaultLoanRate;
    loan.tontine = tontine;
    const loanSaved = await this.dataSource.getRepository(Loan).save(loan);

    this.notificationService.create({
      action: Action.CREATE,
      loanId: loanSaved.id,
      type: TypeNotification.LOAN,
      tontineId: tontine.id,
    },
      user
    );

    return loanSaved;
  }

  async findAll(tontineId: number): Promise<Loan[]> {
    const tontine = await this.dataSource
      .getRepository(Tontine)
      .findOne({ where: { id: tontineId } });
    if (!tontine) {
      throw new BadRequestException('Tontine not found');
    }
    return this.dataSource.getRepository(Loan).find({
      where: { tontine: { id: tontineId } },
      relations: ['author', 'author.user'],
    });
  }

  async findOne(id: number, tontineId: number): Promise<Loan> {
    const loan = await this.dataSource
      .getRepository(Loan)
      .findOne({
        where: { id, tontine: { id: tontineId } },
        relations: ['tontine', 'author', 'author.user'],
      });
    if (!loan) {
      throw new BadRequestException('Loan not found');
    }

    return loan;
  }

  async update(
    id: number,
    updateLoanDto: UpdateLoanDto,
    tontineId: number,
  ): Promise<void> {
    const { amount, status, currency, voters } = updateLoanDto;
    const loan = await this.findOne(id, tontineId);
    if (!loan) {
      throw new BadRequestException('Loan not found');
    }

    await this.tontineService.assertTontineWritable(loan.tontine.id);

    if (amount) {
      loan.amount = amount;
    }
    if (status) {
      loan.status = status;
    }
    if (currency) {
      loan.currency = currency;
    }
    if (voters && voters.length > 0) {
      const votersId = voters
        .filter(async (v) => {
          return !!(await this.dataSource
            .getRepository(Member)
            .findOne({ where: { id: v.id } }));
        })
        .map((v) => v.id);

      const cleanVoters = Array.from(new Set(votersId));
      loan.voters = cleanVoters;
    }

    this.dataSource.getRepository(Loan).save(loan);
  }

  async remove(
    id: number,
    user: User,
    tontineId: number,
    tontineRoles: Role[],
  ) {
    const loan = await this.findOne(id, tontineId);
    if (!loan) {
      throw new BadRequestException('Loan not found');
    }

    await this.tontineService.assertTontineWritable(loan.tontine.id);

    if (
      !tontineRoles.includes(Role.PRESIDENT) &&
      !tontineRoles.includes(Role.ACCOUNT_MANAGER) &&
      loan.author?.user?.username !== user.username
    ) {
      throw new BadRequestException('You are not the author of this loan');
    }

    return this.dataSource.getRepository(Loan).delete(id);
  }

  async vote(id: number, user: User, tontineId: number) {
    const loan = await this.findOne(id, tontineId);
    if (!loan) {
      throw new BadRequestException('Loan not found');
    }

    await this.tontineService.assertTontineWritable(loan.tontine.id);

    const member = await this.dataSource.getRepository(Member).findOne({
      where: { user: { username: user.username } },
    });

    if (!member) {
      throw new BadRequestException('Member not found');
    }

    if (loan.voters?.includes(member.id)) {
      throw new BadRequestException('You already voted');
    }
    if (!loan.voters) {
      loan.voters = [];
    }
    loan.voters.push(member.id);
    this.dataSource.getRepository(Loan).save(loan);
  }
}
