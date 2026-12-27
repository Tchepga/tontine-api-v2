import { ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { User } from 'src/authentification/entities/user.entity';
import { NotificationService } from 'src/notification/notification.service';
import { TontineService } from 'src/tontine/tontine.service';
import { UpdateLoanDto } from './dto/update-loan.dto';
import { StatusLoan } from './enum/status-loan';
import { LoanController } from './loan.controller';
import { LoanService } from './loan.service';

describe("Modification d'un prêt", () => {
  const save = jest.fn(async (loan) => loan);
  let loan: { amount: number; status: StatusLoan };
  let controller: LoanController;

  beforeEach(() => {
    save.mockClear();
    loan = {
      id: 1,
      amount: 100,
      status: StatusLoan.PENDING,
      tontine: { id: 7 },
      author: { user: { username: 'alice.a' } },
    } as never;
    controller = new LoanController(
      new LoanService(
        {
          getRepository: () => ({ findOne: async () => loan, save }),
        } as unknown as DataSource,
        {} as NotificationService,
        { assertTontineWritable: jest.fn() } as unknown as TontineService,
      ),
    );
  });

  const update = (dto: UpdateLoanDto, username: string, role: Role) =>
    controller.update('1', dto, {
      user: { username } as User,
      tontineId: 7,
      tontineRoles: [role],
    });

  it.each([Role.TONTINARD, Role.SECRETARY])(
    'refuse le changement de statut par %s, même sur son propre prêt',
    async (role) => {
      await expect(
        update({ status: StatusLoan.APPROVED }, 'alice.a', role),
      ).rejects.toThrow(ForbiddenException);
      expect(loan.status).toBe(StatusLoan.PENDING);
      expect(save).not.toHaveBeenCalled();
    },
  );

  // Rôles auxquels l'application installée propose ce changement.
  it.each([
    Role.PRESIDENT,
    Role.VICE_PRESIDENT,
    Role.ACCOUNT_MANAGER,
    Role.OFFICE_MANAGER,
  ])('accepte le changement de statut par %s', async (role) => {
    await update({ status: StatusLoan.APPROVED }, 'bob.b', role);
    expect(loan.status).toBe(StatusLoan.APPROVED);
    expect(save).toHaveBeenCalled();
  });

  it('laisse le demandeur corriger le montant en attente', async () => {
    await update({ amount: 80 }, 'alice.a', Role.TONTINARD);
    expect(loan.amount).toBe(80);
  });

  it("refuse de modifier le prêt d'un autre membre", async () => {
    await expect(
      update({ amount: 80 }, 'bob.b', Role.TONTINARD),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuse au demandeur de modifier un prêt déjà approuvé', async () => {
    loan.status = StatusLoan.APPROVED;
    await expect(
      update({ amount: 80 }, 'alice.a', Role.TONTINARD),
    ).rejects.toThrow(ForbiddenException);
  });
});
