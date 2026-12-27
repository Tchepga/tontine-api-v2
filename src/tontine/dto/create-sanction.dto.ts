import { Type } from 'class-transformer';
import { IsDate, IsNumber, IsOptional, IsString } from 'class-validator';

export class CreateSanctionDto {
  @IsString()
  type: string;

  @IsString()
  description: string;

  @IsNumber()
  memberId: number;

  @IsOptional()
  @Type(() => Date)
  @IsDate({ message: 'La date de début est invalide' })
  startDate?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate({ message: 'La date de fin est invalide' })
  endDate?: Date;
}
