import {
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreatePotDistributionDto {
  @IsInt()
  recipientId: number;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Montant invalide' })
  @IsPositive({ message: 'Le montant doit être positif' })
  amount: number;

  @IsDateString()
  period: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  notes?: string;
}
