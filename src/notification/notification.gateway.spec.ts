import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { NotificationGateway } from './notification.gateway';
import { NotificationService } from './notification.service';

describe('NotificationGateway', () => {
  let gateway: NotificationGateway;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationGateway,
        {
          provide: NotificationService,
          useValue: {
            create: jest.fn(),
            findAll: jest.fn(),
            findFromTontine: jest.fn(),
            isTokenAccountActive: jest.fn().mockResolvedValue(false),
          },
        },
        {
          provide: JwtService,
          useValue: {
            verifyAsync: jest.fn(),
          },
        },
      ],
    }).compile();

    gateway = module.get<NotificationGateway>(NotificationGateway);
  });

  it('should be defined', () => {
    expect(gateway).toBeDefined();
  });

  it("déconnecte le jeton d'un compte supprimé", async () => {
    (gateway as any).jwtService.verifyAsync.mockResolvedValue({
      username: 'alice',
      memberId: 1,
    });
    const client = {
      handshake: { query: { token: 'old-token' } },
      data: {} as any,
      disconnect: jest.fn(),
    };

    await gateway.handleConnection(client as any);

    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.data.user).toBeUndefined();
  });
});
