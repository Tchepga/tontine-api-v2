import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import { IsOptional, ValidateNested } from 'class-validator';
import { CreateTontineDto } from './create-tontine.dto';
import { OpeningHistoryDto } from './opening-history.dto';

export class UpdateTontineDto extends PartialType(CreateTontineDto) {
  title?: string;
  legacy?: string;

  /** `null` l'efface. */
  @IsOptional()
  @ValidateNested()
  @Type(() => OpeningHistoryDto)
  openingHistory?: OpeningHistoryDto | null;
}
