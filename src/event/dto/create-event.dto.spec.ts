import { ValidationPipe } from '@nestjs/common';
import { CreateEventDto } from './create-event.dto';

// Mêmes options que le ValidationPipe global (main.ts).
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const validate = (body: object) =>
  pipe.transform(body, { type: 'body', metatype: CreateEventDto });

const base = {
  tontineId: 1,
  title: 'Réunion',
  type: 'MEETING',
  description: 'Bilan',
  startDate: '2027-01-10T15:00:00.000Z',
};

describe('CreateEventDto', () => {
  it('accepte les participants envoyés par le mobile', async () => {
    const dto = await validate({ ...base, participants: [1, 2] });
    expect(dto.participants).toEqual([1, 2]);
  });

  it('accepte un événement sans participants', async () => {
    await expect(validate(base)).resolves.toBeDefined();
  });

  it('refuse des participants invalides', async () => {
    await expect(validate({ ...base, participants: ['x'] })).rejects.toThrow();
  });
});
