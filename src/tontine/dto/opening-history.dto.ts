import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class OpeningWithdrawalDto {
  /** Nom libre : la personne n'est pas forcément membre de la tontine. */
  @IsString()
  @IsNotEmpty({ message: 'Le nom est requis' })
  @MaxLength(80)
  name: string;

  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Montant du retrait invalide' })
  @IsPositive({ message: 'Le retrait doit être positif' })
  amount: number;
}

/** Simple trace : ni le solde ni les parts n'en dépendent. */
export class OpeningHistoryDto {
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Total invalide' })
  @IsPositive({ message: 'Le total doit être positif' })
  total: number;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OpeningWithdrawalDto)
  withdrawals: OpeningWithdrawalDto[];
}
