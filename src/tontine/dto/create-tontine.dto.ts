import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNotEmptyObject,
  IsNumber,
  IsString,
  IsEnum,
  IsOptional,
  IsPositive,
  Max,
  Min,
  ValidateNested,
  IsDateString,
} from 'class-validator';
import { CreateMemberDto } from 'src/member/dto/create-member.dto';
import { ConfigTontine } from '../entities/config-tontine.entity';
import { Type } from 'class-transformer';
import { SystemType } from '../enum/system-type';

export class RateMapDto {
  /** Envoyé par l'application, ignoré à l'enregistrement. */
  @IsOptional()
  @IsNumber()
  id?: number;

  @IsNumber()
  rate: number;

  @IsNumber()
  maxAmount: number;

  @IsNumber()
  minAmount: number;
}

export class CreateConfigTontineDto {
  @IsNumber()
  defaultLoanRate: number | undefined;

  @IsNumber()
  defaultLoanDuration: number | undefined;

  @IsString()
  @IsIn(['DAILY', 'WEEKLY', 'MONTHLY'], {
    message:
      "La période de boucle doit être l'une des suivantes : DAILY, WEEKLY, ou MONTHLY",
  })
  loopPeriod: 'DAILY' | 'WEEKLY' | 'MONTHLY';

  @IsOptional()
  @IsNumber()
  minLoanAmount: number | undefined;

  @IsNumber()
  countPersonPerMovement: number | undefined;

  @IsString()
  movementType: 'ROTATIVE' | 'CUMULATIVE' | undefined;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RateMapDto)
  rateMaps: RateMapDto[] | undefined;

  @IsNumber()
  countMaxMember: number | undefined;

  @IsEnum(SystemType)
  systemType: SystemType;

  // Absents des anciennes versions de l'application : le réglage ne change pas.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Montant de cotisation invalide' })
  @IsPositive({ message: 'La cotisation doit être positive' })
  contributionPerShare?: number | null;

  @IsOptional()
  @IsBoolean()
  fundEnabled?: boolean;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Montant du fonds invalide' })
  @IsPositive({ message: 'Le fonds doit être positif' })
  fundPerShare?: number | null;

  @IsOptional()
  @IsBoolean()
  reminderMissingDepositsEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(7)
  reminderDaysBefore?: number;

  @IsOptional()
  @IsBoolean()
  potDistributionEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  savingsChallengeEnabled?: boolean;
}

export class CreateTontineDto {
  @IsString({ message: 'Le titre de la tontine est requis' })
  title: string;

  legacy: string;

  @IsNotEmpty({ message: 'Un membre au minimum lors de la creation' })
  members: CreateMemberDto[];

  @IsNotEmptyObject({ nullable: false })
  config: CreateConfigTontineDto;

  @IsString()
  @IsIn(['FCFA', 'USD', 'EUR'], {
    message: "La devise doit être l'une des suivantes : FCFA, USD, ou EUR",
  })
  currency: 'FCFA' | 'USD' | 'EUR';
}

export function createToConfigTontineDtoToConfigTontine(
  createConfigTontineDto: CreateConfigTontineDto
) {
  const {
    defaultLoanRate,
    defaultLoanDuration,
    loopPeriod,
    minLoanAmount,
    countPersonPerMovement,
    movementType,
    countMaxMember,
    systemType,
    contributionPerShare,
    fundEnabled,
    fundPerShare,
    reminderMissingDepositsEnabled,
    reminderDaysBefore,
    potDistributionEnabled,
    savingsChallengeEnabled,
  } = createConfigTontineDto;
  const configTontine = new ConfigTontine();
  configTontine.defaultLoanRate = defaultLoanRate;
  configTontine.defaultLoanDuration = defaultLoanDuration;
  configTontine.loopPeriod = loopPeriod;
  configTontine.minLoanAmount = minLoanAmount;
  configTontine.countPersonPerMovement = countPersonPerMovement;
  configTontine.movementType = movementType;
  configTontine.countMaxMember = countMaxMember;
  configTontine.systemType = systemType;
  configTontine.contributionPerShare = contributionPerShare ?? null;
  configTontine.fundEnabled = fundEnabled ?? false;
  configTontine.fundPerShare = fundPerShare ?? null;
  configTontine.reminderMissingDepositsEnabled =
    reminderMissingDepositsEnabled ?? true;
  configTontine.reminderDaysBefore = reminderDaysBefore ?? 3;
  configTontine.potDistributionEnabled = potDistributionEnabled ?? false;
  configTontine.savingsChallengeEnabled = savingsChallengeEnabled ?? false;
  return configTontine;
}

export class PartOrderDto {
  @IsNumber()
  memberId: number;

  @IsNumber()
  order: number;

  @IsOptional()
  @IsDateString()
  period: Date;
}
