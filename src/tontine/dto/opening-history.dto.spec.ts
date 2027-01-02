import { ValidationPipe } from '@nestjs/common';
import { UpdateTontineDto } from './update-tontine.dto';

describe('openingHistory', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const send = (openingHistory: unknown) =>
    pipe.transform(
      { openingHistory },
      { type: 'body', metatype: UpdateTontineDto },
    );

  it('accepte un nom libre, et null pour effacer', async () => {
    const history = {
      total: 100.5,
      withdrawals: [{ name: 'Dia', amount: 20.25 }],
    };
    expect((await send(history)).openingHistory).toEqual(history);
    expect((await send(null)).openingHistory).toBeNull();
  });

  it.each([
    [{ total: 0, withdrawals: [] }],
    [{ total: 100 }],
    [{ total: 100, withdrawals: [{ name: '', amount: 1 }] }],
    [{ total: 100, withdrawals: [{ name: 'Dia', amount: -1 }] }],
  ])('refuse %j', (history) => expect(send(history)).rejects.toThrow());
});
