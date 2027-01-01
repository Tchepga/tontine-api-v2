import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ROLES_KEY } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import {
  CreateConfigTontineDto,
  CreateTontineDto,
  createToConfigTontineDtoToConfigTontine,
} from './dto/create-tontine.dto';
import { TontineStatus } from './enum/tontine-status';
import { TontineController } from './tontine.controller';
import { TontineService } from './tontine.service';

describe("Réglages envoyés par l'application", () => {
  // Mêmes options que main.ts.
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  // Prêts masqués : valeurs par défaut, sans `rateMaps`.
  const config = {
    defaultLoanRate: 2,
    defaultLoanDuration: 30,
    loopPeriod: 'MONTHLY',
    minLoanAmount: 100,
    countPersonPerMovement: 1,
    movementType: 'ROTATIVE',
    countMaxMember: 12,
    systemType: 'PART',
  };
  const newRate = { id: 1798384000000, minAmount: 0, maxAmount: 500, rate: 3 };
  const parseConfig = (body: object): Promise<CreateConfigTontineDto> =>
    pipe.transform(body, { type: 'body', metatype: CreateConfigTontineDto });

  it("accepte la création d'une tontine", async () => {
    const dto = await pipe.transform(
      {
        title: 'Test',
        currency: 'EUR',
        members: [
          {
            username: 'alice.a',
            firstname: 'Alice',
            lastname: 'A',
            phone: '+33600000000',
            country: 'FR',
          },
        ],
        config: { ...config, rateMaps: [] },
      },
      { type: 'body', metatype: CreateTontineDto },
    );
    expect(dto.config).toEqual({ ...config, rateMaps: [] });
  });

  it('active les rappels et pas la remise du pot par défaut', async () => {
    expect(
      createToConfigTontineDtoToConfigTontine(await parseConfig(config)),
    ).toMatchObject({
      reminderMissingDepositsEnabled: true,
      reminderDaysBefore: 3,
      potDistributionEnabled: false,
    });
    const chosen = {
      reminderMissingDepositsEnabled: false,
      reminderDaysBefore: 0,
      potDistributionEnabled: true,
    };
    expect(
      createToConfigTontineDtoToConfigTontine(
        await parseConfig({ ...config, ...chosen }),
      ),
    ).toMatchObject(chosen);
    await expect(
      parseConfig({ ...config, reminderDaysBefore: 8 }),
    ).rejects.toThrow();
  });

  it('garde le nombre maximum de membres choisi à la création', async () => {
    const dto = await parseConfig({ ...config, countMaxMember: 20 });
    expect(createToConfigTontineDtoToConfigTontine(dto).countMaxMember).toBe(
      20,
    );
  });

  it('garde le système choisi à la création', async () => {
    const dto = await parseConfig(config);
    expect(createToConfigTontineDtoToConfigTontine(dto).systemType).toBe(
      'PART',
    );
  });

  it.each([
    ['sans taux', config],
    ['avec une liste vide', { ...config, rateMaps: [] }],
    ['avec un nouveau taux', { ...config, rateMaps: [newRate] }],
  ])('accepte la modification des réglages %s', async (_label, body) => {
    await expect(parseConfig(body)).resolves.toMatchObject(body);
  });

  it.each([
    ['un taux invalide', { ...config, rateMaps: [{ ...newRate, rate: 'x' }] }],
    ['un montant invalide', { ...config, minLoanAmount: 'x' }],
    ['un champ inconnu', { ...config, inconnu: 1 }],
  ])('refuse %s', async (_label, body) => {
    await expect(parseConfig(body)).rejects.toMatchObject({ status: 400 });
  });

  it('réserve la modification des réglages au président', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, TontineController.prototype.updateConfig),
    ).toEqual([Role.PRESIDENT]);
  });

  describe('taux déjà enregistrés', () => {
    const saved = { id: 9, minAmount: 0, maxAmount: 1000, rate: 5 };
    const update = async (body: object) => {
      const repository = {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: 3, rateMaps: [{ ...saved }] }),
        save: jest.fn(async (entity) => entity),
      };
      const service = new TontineService(
        { getRepository: () => repository } as unknown as DataSource,
        {} as MemberService,
        {} as NotificationService,
      );
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 1,
        status: TontineStatus.ACTIVE,
        config: { id: 3 },
      } as any);
      const result = await service.updateConfig(1, await parseConfig(body));
      expect(repository.findOne.mock.calls[0][0].relations).toContain(
        'rateMaps',
      );
      return result;
    };

    it.each([
      ['absente', config],
      ['vide', { ...config, rateMaps: [] }],
    ])('les garde si la liste est %s', async (_label, body) => {
      const result = await update({ ...body, countMaxMember: 20 });
      expect(result.rateMaps).toEqual([saved]);
      expect(result.countMaxMember).toBe(20);
    });

    it('ajoute les nouveaux sans doublon', async () => {
      const result = await update({ ...config, rateMaps: [saved, newRate] });
      expect(result.rateMaps).toEqual([
        saved,
        { minAmount: 0, maxAmount: 500, rate: 3 },
      ]);
    });
  });
});
