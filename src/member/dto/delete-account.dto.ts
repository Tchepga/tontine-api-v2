import { IsNotEmpty, IsString } from 'class-validator';

export class DeleteAccountDto {
  @IsString({ message: 'Le mot de passe est requis' })
  @IsNotEmpty({ message: 'Le mot de passe est requis' })
  password: string;
}
