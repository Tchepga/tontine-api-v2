import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { RolesGuard } from 'src/authentification/entities/roles/roles.guard';
import { SkipTontineContext } from 'src/authentification/entities/roles/skip-tontine-context.decorator';
import { ContestReportDto } from './dto/create-member-report.dto';
import { MemberReportService } from './member-report.service';

/** Signalements qui visent la personne connectée, même exclue de la tontine. */
@UseGuards(RolesGuard)
@SkipTontineContext()
@Roles(Role.TONTINARD)
@Controller('my-report')
export class MyReportController {
  constructor(private readonly memberReportService: MemberReportService) {}

  @Get()
  findMine(@Req() req: any) {
    return this.memberReportService.findMine(req.user.username);
  }

  @Post(':reportId/contest')
  @HttpCode(200)
  contest(
    @Param('reportId') reportId: string,
    @Body() dto: ContestReportDto,
    @Req() req: any,
  ) {
    return this.memberReportService.contest(
      +reportId,
      dto.message,
      req.user.username,
    );
  }

  @Post(':reportId/appeal')
  @HttpCode(200)
  appeal(
    @Param('reportId') reportId: string,
    @Body() dto: ContestReportDto,
    @Req() req: any,
  ) {
    return this.memberReportService.appeal(
      +reportId,
      dto.message,
      req.user.username,
    );
  }
}
