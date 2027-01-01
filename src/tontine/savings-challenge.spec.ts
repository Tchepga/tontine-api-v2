import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { ROLES_KEY } from 'src/authentification/entities/roles/roles.decorator';
import { CreateSavingsChallengeDto } from './dto/savings-challenge.dto';
import { SavingsChallengeController } from './savings-challenge.controller';
import { stepStart } from './utilities/savings-challenge.helper';

describe("Défi d'épargne", () => {
  const start = (startDate: string, rhythm: 'WEEKLY' | 'MONTHLY', step = 1) =>
    stepStart({ startDate, rhythm }, step).toISOString().slice(0, 10);

  it('calcule le début des étapes', () => {
    expect(start('2027-01-04', 'WEEKLY')).toBe('2027-01-04');
    expect(start('2027-01-04', 'WEEKLY', 52)).toBe('2027-12-27');
    expect(start('2027-01-31', 'MONTHLY', 2)).toBe('2027-02-28');
    expect(start('2027-01-31', 'MONTHLY', 3)).toBe('2027-03-31');
    expect(start('2027-11-15', 'MONTHLY', 3)).toBe('2028-01-15');
  });

  const errors = async (values = {}) => {
    const dto = plainToInstance(CreateSavingsChallengeDto, {
      title: 'Défi',
      firstAmount: 500,
      increment: 0,
      stepCount: 52,
      rhythm: 'WEEKLY',
      startDate: '2027-01-04',
      ...values,
    });
    return (await validate(dto)).map((e) => e.property);
  };

  it('valide la création', async () => {
    expect(await errors()).toEqual([]);
    for (const bad of [
      { title: '  ' },
      { firstAmount: 0 },
      { increment: -1 },
      { stepCount: 53 },
      { rhythm: 'DAILY' },
      { startDate: '2027-02-30' },
      { startDate: '2027-01-04T10:00:00Z' },
    ]) {
      expect(await errors(bad)).toEqual(Object.keys(bad));
    }
  });

  it('réserve la création et l’arrêt au bureau', () => {
    const { create, stop, join, setStep } =
      SavingsChallengeController.prototype;
    const roles = (handler: unknown) => Reflect.getMetadata(ROLES_KEY, handler);
    expect(roles(create)).toEqual([Role.OFFICE_MANAGER]);
    expect(roles(stop)).toEqual([Role.OFFICE_MANAGER]);
    expect(roles(join)).toEqual([Role.TONTINARD]);
    expect(roles(setStep)).toEqual([Role.TONTINARD]);
  });
});
