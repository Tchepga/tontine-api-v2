import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { DataSource, getMetadataArgsStorage } from 'typeorm';
import { AuthentificationService } from 'src/authentification/authentification.service';
import { ROLES_KEY } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { User } from 'src/authentification/entities/user.entity';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import { CreateDepositDto } from './dto/create-deposit.dto';
import { Loan } from 'src/loan/entities/loan.entity';
import { CashFlow } from './entities/cashflow.entity';
import { Deposit } from './entities/deposit.entity';
import { PotDistribution } from './entities/pot-distribution.entity';
import { StatusDeposit } from './enum/status-deposit';
import { TontineStatus } from './enum/tontine-status';
import { TontineController } from './tontine.controller';
import { TontineService } from './tontine.service';

describe('Versements', () => {
  const alice = { username: 'alice.a' } as User;
  const body = { amount: 100, memberId: 5 } as CreateDepositDto;

  it('enregistre les montants avec leurs centimes', () => {
    // Sans type explicite, TypeORM tronque les nombres à l'entier.
    const amounts = getMetadataArgsStorage().columns.filter(
      ({ target, propertyName }) =>
        [Deposit, CashFlow, Loan].includes(target as never) &&
        ['amount', 'dividendes', 'openingBalance', 'interestRate'].includes(
          propertyName,
        ),
    );
    expect(amounts).toHaveLength(6);
    expect(amounts.every(({ options }) => options.type === 'double')).toBe(
      true,
    );
  });

  describe('contrôleur', () => {
    const service = { createDeposit: jest.fn(), updateDeposit: jest.fn() };
    const controller = new TontineController(
      service as unknown as TontineService,
      {} as AuthentificationService,
      {} as never,
    );
    const statusFor = (tontineRoles: Role[], globalRole = Role.TONTINARD) => {
      service.createDeposit.mockClear();
      const user = { username: 'alice.a', role: [globalRole] };
      controller.createDeposit('1', body, { user, tontineRoles });
      return service.createDeposit.mock.calls[0][2];
    };

    it('ignore le rôle global du compte', () => {
      expect(statusFor([Role.TONTINARD], Role.PRESIDENT)).toBe(
        StatusDeposit.PENDING,
      );
    });

    it.each([Role.PRESIDENT, Role.VICE_PRESIDENT, Role.ACCOUNT_MANAGER])(
      'valide directement le versement saisi par %s',
      (role) => {
        expect(statusFor([role])).toBe(StatusDeposit.APPROVED);
      },
    );

    it('réserve la validation au bureau', () => {
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          TontineController.prototype.updateDepositStatus,
        ),
      ).toEqual([Role.ACCOUNT_MANAGER]);
    });
  });

  describe('service', () => {
    const cashflow = { id: 9, amount: 0 };
    let deposits: Deposit[];
    let service: TontineService;

    beforeEach(() => {
      cashflow.amount = 200;
      deposits = [
        {
          id: 1,
          amount: 100,
          status: StatusDeposit.APPROVED,
          creationDate: new Date('2026-12-05'),
          author: { id: 5, user: { username: 'alice.a' } },
        },
        {
          id: 2,
          amount: 50,
          status: StatusDeposit.PENDING,
          creationDate: new Date('2026-12-05'),
          author: { id: 6, user: { username: 'bob.b' } },
        },
      ] as Deposit[];
      const depositRepository = {
        find: async () => deposits,
        findOne: async ({ where }) => deposits.find((d) => d.id === where.id),
        save: async (deposit) => deposit,
        update: async (id: number) => {
          deposits = deposits.filter((d) => d.id !== id);
        },
      };
      const cashflowRepository = {
        findOne: async () => cashflow,
        save: async (c) => c,
      };
      const dataSource = {
        transaction: async (run) => run(dataSource),
        getRepository: (entity) =>
          entity === Deposit
            ? depositRepository
            : entity === PotDistribution
              ? { find: async () => [] }
              : cashflowRepository,
      };
      service = new TontineService(
        dataSource as unknown as DataSource,
        { findByUsername: async () => ({ id: 5 }) } as unknown as MemberService,
        { create: jest.fn() } as unknown as NotificationService,
      );
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 1,
        status: TontineStatus.ACTIVE,
        cashFlow: cashflow,
        config: { loopPeriod: 'MONTHLY' },
        members: [{ user: { username: 'alice.a' } }],
      } as never);
    });

    it('valide un versement et met le solde à jour', async () => {
      await service.updateDepositStatus(1, 2, StatusDeposit.APPROVED, alice);
      expect(deposits[1].status).toBe(StatusDeposit.APPROVED);
      expect(cashflow.amount).toBe(150);
    });

    it('garde les centimes, sans résidu de calcul', async () => {
      deposits[0].amount = 0.1;
      deposits[1].amount = 0.2;
      await service.updateDepositStatus(1, 2, StatusDeposit.APPROVED, alice);
      expect(cashflow.amount).toBe(0.3);
    });

    it('retire du solde un versement rejeté', async () => {
      await service.updateDepositStatus(1, 1, StatusDeposit.REJECTED, alice);
      expect(cashflow.amount).toBe(0);
    });

    it('retire du solde un versement supprimé', async () => {
      await service.removeDeposit(1, 1, alice);
      expect(cashflow.amount).toBe(0);
    });

    it('empêche un membre de valider son propre versement', async () => {
      await service.updateDeposit(
        1,
        1,
        { ...body, status: StatusDeposit.APPROVED },
        alice,
        false,
      );
      expect(deposits[0].status).toBe(StatusDeposit.PENDING);
      expect(cashflow.amount).toBe(0);
    });

    it("empêche un membre de modifier le versement d'un autre", async () => {
      await expect(
        service.updateDeposit(1, 2, body, alice, false),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
