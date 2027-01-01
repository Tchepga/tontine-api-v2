import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from './roles.enum';
import { ROLES_KEY } from './roles.decorator';
import { IS_PUBLIC_KEY } from '../public.decorator';
import { SKIP_TONTINE_CONTEXT_KEY } from './skip-tontine-context.decorator';
import { TONTINE_ID_PARAM_KEY } from './tontine-id-param.decorator';
import { RolesGuard } from './roles.guard';
import { TontineController } from 'src/tontine/tontine.controller';
import { TontineService } from 'src/tontine/tontine.service';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: Reflector;
  let jwtService: JwtService;
  let tontineService: TontineService;

  const createContext = (request: Record<string, unknown>): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as ExecutionContext;

  beforeEach(() => {
    reflector = new Reflector();
    jwtService = {
      verifyAsync: jest.fn(),
    } as unknown as JwtService;
    tontineService = {
      getMemberRoles: jest.fn(),
      isTokenAccountActive: jest.fn().mockResolvedValue(true),
    } as unknown as TontineService;
    guard = new RolesGuard(reflector, jwtService, tontineService);
  });

  it('allows @SkipTontineContext routes with JWT but without tontine-id', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (key === IS_PUBLIC_KEY) return false;
      if (key === ROLES_KEY) return [Role.TONTINARD];
      if (key === SKIP_TONTINE_CONTEXT_KEY) return true;
      return undefined;
    });
    jest.spyOn(jwtService, 'verifyAsync').mockResolvedValue({ username: 'alice' });

    const request = {
      headers: { authorization: 'Bearer valid-token' },
    };
    const context = createContext(request);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(tontineService.getMemberRoles).not.toHaveBeenCalled();
    expect(request['user']).toEqual({ username: 'alice' });
  });

  it('still requires JWT on @SkipTontineContext routes', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (key === IS_PUBLIC_KEY) return false;
      if (key === ROLES_KEY) return [Role.TONTINARD];
      if (key === SKIP_TONTINE_CONTEXT_KEY) return true;
      return undefined;
    });

    const context = createContext({ headers: {} });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('requires tontine-id when @Roles is set without @SkipTontineContext', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (key === IS_PUBLIC_KEY) return false;
      if (key === ROLES_KEY) return [Role.TONTINARD];
      if (key === SKIP_TONTINE_CONTEXT_KEY) return false;
      return undefined;
    });
    jest.spyOn(jwtService, 'verifyAsync').mockResolvedValue({ username: 'alice' });

    const context = createContext({
      headers: { authorization: 'Bearer valid-token' },
      params: {},
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("vérifie les rôles sur la tontine de l'URL, pas sur celle du header", async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (key === ROLES_KEY) return [Role.PRESIDENT];
      if (key === TONTINE_ID_PARAM_KEY) return 'id';
      return undefined;
    });
    jest.spyOn(jwtService, 'verifyAsync').mockResolvedValue({ username: 'eve' });
    // Eve est présidente de la tontine 1 seulement.
    (tontineService.getMemberRoles as jest.Mock).mockImplementation(
      async (_username, id) => (id === 1 ? [{ role: Role.PRESIDENT }] : []),
    );

    const context = createContext({
      headers: { authorization: 'Bearer valid-token', 'tontine-id': '1' },
      params: { id: '2' },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tontineService.getMemberRoles).toHaveBeenCalledWith('eve', 2);
  });

  it.each([
    [Role.PRESIDENT, true],
    [Role.SECRETARY, true],
    [Role.VICE_PRESIDENT, false],
    [Role.ACCOUNT_MANAGER, false],
    [Role.OFFICE_MANAGER, false],
    [Role.TONTINARD, false],
  ])('désactiver une tontine : %s → %s', async (role, allowed) => {
    jest.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) => {
      if (key === ROLES_KEY) {
        return Reflect.getMetadata(
          ROLES_KEY,
          TontineController.prototype.deactivate,
        );
      }
      if (key === TONTINE_ID_PARAM_KEY) return 'id';
      return undefined;
    });
    jest.spyOn(jwtService, 'verifyAsync').mockResolvedValue({ username: 'a' });
    (tontineService.getMemberRoles as jest.Mock).mockResolvedValue([{ role }]);

    const result = guard.canActivate(
      createContext({
        headers: { authorization: 'Bearer valid-token' },
        params: { id: '1' },
      }),
    );
    if (allowed) {
      await expect(result).resolves.toBe(true);
    } else {
      await expect(result).rejects.toThrow(
        'Seuls le président et le secrétaire',
      );
    }
  });

  it('refuse un jeton de réinitialisation comme jeton de session', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    jest
      .spyOn(jwtService, 'verifyAsync')
      .mockResolvedValue({ username: 'alice', purpose: 'password-reset' });

    await expect(
      guard.canActivate(
        createContext({ headers: { authorization: 'Bearer reset-token' } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("refuse le jeton d'un compte supprimé, même sans rôle requis", async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    const payload = { username: 'alice', memberId: 1 };
    jest.spyOn(jwtService, 'verifyAsync').mockResolvedValue(payload);
    (tontineService.isTokenAccountActive as jest.Mock).mockResolvedValue(false);

    await expect(
      guard.canActivate(
        createContext({ headers: { authorization: 'Bearer old-token' } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tontineService.isTokenAccountActive).toHaveBeenCalledWith(payload);
  });
});
