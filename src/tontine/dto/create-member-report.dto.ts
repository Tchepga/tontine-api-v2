import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ReportReason } from '../enum/report-reason';

const CHOSEN_REASONS = Object.values(ReportReason).filter(
  (reason) => reason !== ReportReason.SANCTION,
);

/** Motif du signalement. Un motif « autre » doit être expliqué. */
export class MemberReportReasonDto {
  @IsIn(CHOSEN_REASONS, { message: 'Motif de signalement invalide' })
  reason: ReportReason;

  @ValidateIf(
    (dto: MemberReportReasonDto) =>
      dto.reason === ReportReason.OTHER || dto.description != null,
  )
  @IsString()
  @IsNotEmpty({ message: 'Expliquez le motif du signalement' })
  @MaxLength(500)
  description?: string;
}

export class CreateMemberReportDto extends MemberReportReasonDto {
  @IsInt()
  memberId: number;
}

export class ContestReportDto {
  @IsString()
  @IsNotEmpty({ message: 'Expliquez pourquoi vous contestez' })
  @MaxLength(500)
  message: string;
}
