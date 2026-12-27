import {
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
import { EventType } from '../enum/event-type';

export class CreateEventDto {
  @IsNumber()
  tontineId: number;

  @IsString()
  title: string;

  @IsEnum(EventType, { message: 'Invalid type' })
  type: EventType;

  @IsString()
  description: string;

  @IsDateString()
  startDate?: Date;

  @IsDateString()
  @IsOptional()
  endDate?: Date;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true, message: 'Les participants sont invalides' })
  participants?: number[];
}
