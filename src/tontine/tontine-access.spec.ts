import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import * as fs from 'fs';
import { DataSource } from 'typeorm';
import { AuthentificationService } from 'src/authentification/authentification.service';
import { ROLES_KEY } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { User } from 'src/authentification/entities/user.entity';
import { MemberService } from 'src/member/member.service';
import { NotificationService } from 'src/notification/notification.service';
import { CreateDepositDto } from './dto/create-deposit.dto';
import { StatusDeposit } from './enum/status-deposit';
import { TontineController } from './tontine.controller';
import { TontineService } from './tontine.service';

describe("Contrôles d'accès des tontines", () => {
  const req = { user: { username: 'alice.a' } };

  it('réserve la modification de la tontine au président', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, TontineController.prototype.update),
    ).toEqual([Role.PRESIDENT]);
  });

  describe('pièces jointes des rapports', () => {
    const service = { createRapport: jest.fn(), getRapport: jest.fn() };
    const controller = new TontineController(
      service as unknown as TontineService,
      {} as AuthentificationService,
      {} as never,
    );

    const res = { header: jest.fn() } as never as FastifyReply & {
      header: jest.Mock;
    };
    let writeFile: jest.SpyInstance;
    let readFile: jest.SpyInstance;

    beforeEach(() => {
      jest.clearAllMocks();
      writeFile = jest.spyOn(fs.promises, 'writeFile').mockResolvedValue();
      jest.spyOn(fs.promises, 'mkdir').mockResolvedValue(undefined);
      readFile = jest.spyOn(fs, 'readFileSync').mockReturnValue('');
    });

    afterEach(() => jest.restoreAllMocks());

    it('ignore un nom de fichier envoyé sans pièce jointe', async () => {
      await controller.createRapport(req, '1', {
        title: 'Titre',
        content: '',
        attachmentFilename: '../../.env',
      });
      const saved = service.createRapport.mock.calls[0][2];
      expect(saved.attachmentFilename).toBeUndefined();
    });

    it('enregistre toujours la pièce jointe dans le dossier des rapports', async () => {
      await controller.createRapport(req, '1', {
        title: 'Titre',
        content: '',
        attachment: 'YQ==',
        attachmentFilename: '../../compte-rendu.pdf',
      });
      const [path] = writeFile.mock.calls[0];
      expect(path).toMatch(/^\.\/upload\/rapports\/\d+-compte-rendu\.pdf$/);
    });

    it('ne lit aucun fichier hors du dossier, même déjà enregistré', async () => {
      service.getRapport.mockResolvedValue({
        attachmentFilename: '../../.env',
      });
      await controller.getAttachment('1', '1', req, res);
      expect(readFile).toHaveBeenCalledWith('upload/rapports/.env');
    });

    it("donne le nom du fichier, pour que l'app puisse l'ouvrir", async () => {
      service.getRapport.mockResolvedValue({
        attachmentFilename: '17-clôture "2026"\r\nX: 1.pdf',
      });
      await controller.getAttachment('1', '1', req, res);
      expect(res.header).toHaveBeenCalledWith(
        'Content-Disposition',
        'attachment; filename="17-cloture _2026___X_ 1.pdf"',
      );
    });

    it('répond 404 sans pièce jointe', async () => {
      service.getRapport.mockResolvedValue({ attachmentFilename: null });
      await expect(controller.getAttachment('1', '1', req, res)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('service', () => {
    const repository = { findOne: jest.fn(), save: jest.fn(async (e) => e) };
    let service: TontineService;

    beforeEach(() => {
      jest.clearAllMocks();
      service = new TontineService(
        { getRepository: () => repository } as unknown as DataSource,
        {} as MemberService,
        { create: jest.fn() } as unknown as NotificationService,
      );
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 1,
        cashFlow: { id: 9 },
        members: [{ id: 5, user: { username: 'alice.a' } }],
      } as never);
    });

    it("refuse un versement au nom d'une personne extérieure", async () => {
      await expect(
        service.createDeposit(
          1,
          { amount: 10, memberId: 99 } as CreateDepositDto,
          StatusDeposit.PENDING,
          { username: 'alice.a' } as User,
        ),
      ).rejects.toThrow(NotFoundException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it("ne laisse pas viser la sanction d'une autre tontine", async () => {
      repository.findOne.mockResolvedValue({ id: 3, description: 'Avant' });
      const body = { id: 77, tontine: { id: 8 }, description: 'Après' };
      const saved = await service.updateSanction(1, 3, body as never);
      expect(saved).toMatchObject({ id: 3, description: 'Après' });
      expect(saved).not.toHaveProperty('tontine');
    });
  });
});
