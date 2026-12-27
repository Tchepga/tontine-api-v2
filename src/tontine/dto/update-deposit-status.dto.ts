import { IsIn } from 'class-validator';
import { StatusDeposit } from '../enum/status-deposit';

export class UpdateDepositStatusDto {
  @IsIn([StatusDeposit.APPROVED, StatusDeposit.REJECTED], {
    message: 'Le statut doit être VALIDATED ou REJECTED',
  })
  status: StatusDeposit;
}
