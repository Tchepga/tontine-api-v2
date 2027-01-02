import {
  Body,
  Controller,
  Delete,
  Patch,
  Post,
  ValidationPipe,
} from '@nestjs/common';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import { acceptEmptyJsonBody } from './empty-body.helper';

class NameDto {
  @IsString()
  name: string;
}

@Controller()
class EmptyBodyController {
  @Post('close')
  close() {
    return { done: true };
  }

  @Patch('confirm')
  confirm() {
    return { done: true };
  }

  @Delete('item')
  remove() {
    return { done: true };
  }

  @Post('name')
  name(@Body() dto: NameDto) {
    return dto;
  }
}

/** En-têtes exacts du client Dart de l'application. */
const headers = { 'content-type': 'application/json', 'content-length': '0' };

describe('Requêtes JSON sans contenu', () => {
  const start = async (fixed: boolean) => {
    const module = await Test.createTestingModule({
      controllers: [EmptyBodyController],
    }).compile();
    const app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    if (fixed) acceptEmptyJsonBody(app);
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    return app;
  };
  let app: NestFastifyApplication;
  afterEach(() => app.close());

  it('sont refusées par Fastify sans la correction', async () => {
    app = await start(false);
    const res = await app.inject({ method: 'POST', url: '/close', headers });
    expect(res.statusCode).toBe(400);
  });

  it.each([
    ['POST', '/close', 201],
    ['PATCH', '/confirm', 200],
    ['DELETE', '/item', 200],
  ] as const)('%s %s atteint la route', async (method, url, status) => {
    app = await start(true);
    const res = await app.inject({ method, url, headers });
    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual({ done: true });
  });

  it('garde la validation et la lecture du contenu', async () => {
    app = await start(true);
    const post = (payload?: string) =>
      app.inject({
        method: 'POST',
        url: '/name',
        headers: { 'content-type': 'application/json' },
        payload,
      });
    expect((await post()).statusCode).toBe(400);
    expect((await post('{"name":')).statusCode).toBe(400);
    const ok = await post('{"name":"Awa"}');
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toEqual({ name: 'Awa' });
  });
});
