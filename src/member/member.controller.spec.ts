import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { RolesGuard } from 'src/authentification/entities/roles/roles.guard';
import { MemberController } from './member.controller';
import { MemberService } from './member.service';

describe('MemberController', () => {
  let controller: MemberController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MemberController],
      providers: [
        {
          provide: MemberService,
          useValue: {
            create: jest.fn(),
            findByUsername: jest.fn(),
            update: jest.fn(),
            remove: jest.fn(),
            deleteAccount: jest.fn(),
            assertBelongsToTontine: jest.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<MemberController>(MemberController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it("refuse de modifier le profil d'un autre membre", async () => {
    const service = (controller as any).memberService;
    service.findByUsername.mockResolvedValue({ id: 1 });

    await expect(
      controller.update('2', { user: { username: 'alice' } }, {
        email: 'pirate@test.com',
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.update).not.toHaveBeenCalled();
  });

  it('met à jour son propre profil', async () => {
    const service = (controller as any).memberService;
    service.findByUsername.mockResolvedValue({ id: 1 });

    await controller.updateMe({ user: { username: 'alice' } }, {
      firstname: 'Alice',
    } as any);
    expect(service.update).toHaveBeenCalledWith(1, { firstname: 'Alice' });
  });
});
