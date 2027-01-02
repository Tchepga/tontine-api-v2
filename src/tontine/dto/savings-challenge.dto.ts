import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SavingsRhythm } from '../entities/savings-challenge.entity';

export class CreateSavingsChallengeDto {
  @IsString()
  @Matches(/\S/, { message: 'Le nom du défi est requis' })
  @MaxLength(80)
  title: string;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Montant invalide' })
  @IsPositive({ message: 'Le montant doit être positif' })
  @Max(1_000_000_000)
  firstAmount: number;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Montant invalide' })
  @Min(0)
  @Max(1_000_000_000)
  increment: number;

  @IsInt()
  @Min(2)
  @Max(52)
  stepCount: number;

  @IsIn(['WEEKLY', 'MONTHLY'])
  rhythm: SavingsRhythm;

  /** Jour sans heure : une heure pourrait changer le jour selon le pays. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date de début invalide' })
  @IsDateString({ strict: true }, { message: 'Date de début invalide' })
  startDate: string;
}

export class CheckSavingsStepDto {
  @IsBoolean()
  done: boolean;
}
