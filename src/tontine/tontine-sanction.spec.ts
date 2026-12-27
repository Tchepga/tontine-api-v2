import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { ROLES_KEY } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import dataSourceConfig from 'src/database/data-source';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import { CreateSanctionDto } from './dto/create-sanction.dto';
import { Sanction } from './entities/sanction.entity';
import { TontineStatus } from './enum/tontine-status';
import { TontineController } from './tontine.controller';
import { TontineService } from './tontine.service';

describe('Sanctions', () => {
  const member = {
    id: 5,
    firstname: 'Alice',
    lastname: 'A',
    user: { username: 'alice.a' },
  };
  const tontine = { id: 1, status: TontineStatus.ACTIVE, members: [member] };

  describe('validation des dates', () => {
    // Mêmes options que main.ts.
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const validate = (body: object) =>
      pipe.transform(body, { type: 'body', metatype: CreateSanctionDto });
    const body = { type: 'WARNING', description: 'Retard', memberId: 5 };

    it("accepte les dates envoyées par l'application", async () => {
      const dto = await validate({
        ...body,
        startDate: '2026-12-27T10:00:00.000',
        endDate: '2027-01-27T00:00:00.000',
      });
      expect(dto.startDate).toBeInstanceOf(Date);
      expect(dto.endDate).toBeInstanceOf(Date);
    });

    it('accepte une sanction sans date', async () => {
      await expect(validate(body)).resolves.toMatchObject(body);
    });

    it('refuse une date invalide', async () => {
      await expect(
        validate({ ...body, startDate: 'demain' }),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('service', () => {
    const repository = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
    };
    let service: TontineService;

    beforeEach(() => {
      jest.resetAllMocks();
      service = new TontineService(
        { getRepository: () => repository } as unknown as DataSource,
        {} as MemberService,
        {} as NotificationService,
      );
      jest.spyOn(service, 'findOne').mockResolvedValue(tontine as any);
    });

    it('crée une sanction datée et renvoie le membre sanctionné', async () => {
      repository.save.mockImplementation(async (s) => ({ ...s, id: 7 }));
      const startDate = new Date('2026-12-27T10:00:00Z');

      const result = await service.createSanction(1, {
        type: 'WARNING',
        description: 'Retard',
        memberId: 5,
        startDate,
      });

      expect(repository.save.mock.calls[0][0].sanctionedMembers).toEqual([
        member,
      ]);
      expect(result).toMatchObject({ id: 7, startDate, gulty: member });
      expect(result).not.toHaveProperty('tontine');
    });

    it('refuse un membre extérieur à la tontine', async () => {
      await expect(
        service.createSanction(1, {
          type: 'WARNING',
          description: 'Retard',
          memberId: 99,
        }),
      ).rejects.toMatchObject({ status: 404 });
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('liste les sanctions, même anciennes et sans membre', async () => {
      repository.find.mockResolvedValue([
        { id: 2, sanctionedMembers: [member] },
        { id: 1, sanctionedMembers: [] },
      ]);

      const result = await service.getSanctions(1, 'alice.a');

      expect(result.map((s) => s.gulty)).toEqual([member, null]);
      expect(repository.find.mock.calls[0][0].where).toEqual({
        tontine: { id: 1 },
      });
    });

    it('refuse la liste à un non-membre', async () => {
      await expect(service.getSanctions(1, 'eve')).rejects.toMatchObject({
        status: 403,
      });
      expect(repository.find).not.toHaveBeenCalled();
    });
  });

  it('ouvre la liste aux membres et réserve la suppression au bureau', () => {
    const roles = (method: keyof TontineController) =>
      Reflect.getMetadata(ROLES_KEY, TontineController.prototype[method]);
    expect(roles('getSanctions')).toEqual(roles('getRapports'));
    expect(roles('getSanctions')).toEqual([Role.TONTINARD]);
    expect(roles('deleteSanction')).toEqual([Role.OFFICE_MANAGER]);
  });

  describe('requêtes TypeORM (sans connexion)', () => {
    const queries: { sql: string; params: unknown[] }[] = [];
    let ds: DataSource;

    beforeAll(async () => {
      ds = new DataSource({
        type: 'mysql',
        host: '127.0.0.1',
        port: 1,
        database: 'aucune',
        entities: dataSourceConfig.options.entities,
      });
      await (ds as any).buildMetadatas();
      const createQueryRunner = ds.createQueryRunner.bind(ds);
      // Aucune requête ne quitte le test : l'exécuteur les enregistre.
      ds.createQueryRunner = ((mode: any) => {
        const runner = createQueryRunner(mode) as QueryRunner;
        const noop = async () => undefined;
        Object.assign(runner, {
          connect: noop,
          startTransaction: noop,
          commitTransaction: noop,
          rollbackTransaction: noop,
          release: noop,
          query: async (
            sql: string,
            params: unknown[],
            structured: boolean,
          ) => {
            queries.push({ sql, params });
            let raw: any = { insertId: 7, affectedRows: 1 };
            if (sql.startsWith('SELECT')) {
              raw = sql.includes('FROM `member_sanctions_sanction`')
                ? [{ sanctionId: 7, memberId: 5 }]
                : [{ Sanction_id: 7, Sanction_type: 'WARNING' }];
            }
            return structured ? { raw, records: raw, affected: 1 } : raw;
          },
        });
        return runner;
      }) as any;
    });

    beforeEach(() => {
      queries.length = 0;
    });

    it('enregistre le lien dans la table de jonction existante', async () => {
      const repository = ds.getRepository(Sanction);
      await repository.save(
        repository.create({
          type: 'WARNING',
          description: 'Retard',
          sanctionedMembers: [{ id: 5 }],
        }),
      );
      const insert = queries.find(({ sql }) =>
        sql.startsWith('INSERT INTO `member_sanctions_sanction`'),
      );
      expect(insert?.sql).toContain('(`sanctionId`, `memberId`)');
      expect(insert?.params).toEqual([7, 5]);
    });

    it('supprime la sanction sans erreur', async () => {
      const repository = ds.getRepository(Sanction);
      await repository.remove(repository.create({ id: 7, type: 'WARNING' }));
      expect(
        queries.some(({ sql }) => sql.startsWith('DELETE FROM `sanction`')),
      ).toBe(true);
    });
  });
});
