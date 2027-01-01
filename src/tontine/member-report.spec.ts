import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { ROLES_KEY } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { CreateMemberReportDto } from './dto/create-member-report.dto';
import { TontineController } from './tontine.controller';

describe('Signalement des membres', () => {
  it('réserve les signalements au bureau et l’exclusion au président', () => {
    const roles = (method: keyof TontineController) =>
      Reflect.getMetadata(ROLES_KEY, TontineController.prototype[method]);
    expect(roles('getMemberReports')).toEqual([Role.OFFICE_MANAGER]);
    expect(roles('createMemberReport')).toEqual([Role.OFFICE_MANAGER]);
    expect(roles('withdrawMemberReport')).toEqual([Role.OFFICE_MANAGER]);
    expect(roles('maintainMemberReport')).toEqual([Role.OFFICE_MANAGER]);
    expect(roles('getMemberWarning')).toEqual([Role.PRESIDENT]);
    expect(roles('excludeMember')).toEqual([Role.PRESIDENT]);
  });

  describe('validation', () => {
    // Mêmes options que main.ts.
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const validate = (body: object) =>
      pipe.transform(
        { memberId: 5, ...body },
        { type: 'body', metatype: CreateMemberReportDto },
      );

    it('accepte un motif seul, ou « autre » avec une explication', async () => {
      await expect(validate({ reason: 'UNPAID' })).resolves.toBeDefined();
      await expect(
        validate({ reason: 'OTHER', description: 'Insultes' }),
      ).resolves.toBeDefined();
    });

    it.each([
      { reason: 'INCONNU' },
      { reason: 'SANCTION' },
      { reason: 'OTHER' },
      { reason: 'OTHER', description: '' },
      { reason: 'LATE', description: 'x'.repeat(501) },
    ])('refuse %j', async (body) => {
      await expect(validate(body)).rejects.toMatchObject({ status: 400 });
    });
  });
});
