import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import * as fs from 'fs';
import { basename } from 'path';
import { AuthentificationService } from 'src/authentification/authentification.service';
import { Roles } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { RolesGuard } from 'src/authentification/entities/roles/roles.guard';
import { TontineIdParam } from 'src/authentification/entities/roles/tontine-id-param.decorator';
import { SkipTontineContext } from 'src/authentification/entities/roles/skip-tontine-context.decorator';
import { UpdateDepositStatusDto } from './dto/update-deposit-status.dto';
import { CreateDepositDto } from './dto/create-deposit.dto';
import { GetDepositsQueryDto } from './dto/get-deposits-query.dto';
import { CreatePotDistributionDto } from './dto/create-pot-distribution.dto';
import { CreateMeetingRapportDto } from './dto/create-meeting-rapport.dto';
import {
  CreateMemberReportDto,
  MemberReportReasonDto,
} from './dto/create-member-report.dto';
import { CreateSanctionDto } from './dto/create-sanction.dto';
import {
  CreateConfigTontineDto,
  CreateTontineDto,
  PartOrderDto,
} from './dto/create-tontine.dto';
import { UpdateTontineDto } from './dto/update-tontine.dto';
import { Tontine } from './entities/tontine.entity';
import { StatusDeposit } from './enum/status-deposit';
import { MemberReportService } from './member-report.service';
import { TontineService } from './tontine.service';
import {
  attachmentDisposition,
  RAPPORT_UPLOAD_DIR,
  saveRapportFile,
} from './utilities/rapport-file.helper';
import { isMemberOfTontine } from './utilities/service.helper';
import { CreateMemberDto } from 'src/member/dto/create-member.dto';
import { UpdateMemberRolesDto } from './dto/update-member-roles.dto';
import { RestartTontineDto } from './dto/restart-tontine.dto';

/** Président, vice-président et trésorier : mêmes droits que RolesGuard. */
function canManageDeposits(roles: Role[] = []): boolean {
  return [Role.PRESIDENT, Role.VICE_PRESIDENT, Role.ACCOUNT_MANAGER].some(
    (role) => roles.includes(role),
  );
}

@UseGuards(RolesGuard)
@TontineIdParam('id')
@Controller('tontine')
export class TontineController {
  constructor(
    private readonly tontineService: TontineService,
    private readonly userService: AuthentificationService,
    private readonly memberReportService: MemberReportService,
  ) { }

  @Post()
  @SkipTontineContext()
  @Roles(Role.TONTINARD)
  create(@Body() createTontineDto: CreateTontineDto) {
    return this.tontineService.create(createTontineDto);
  }

  @Get(':id')
  @Roles(Role.TONTINARD)
  async findOne(@Param('id') id: string, @Req() req: any) {
    const user = await this.userService.findByUsername(req?.user?.username);
    const tontine = await this.tontineService.findOneWithScopedRoles(+id);

    const isMember = isMemberOfTontine(tontine, user?.username);
    if (!isMember) {
      throw new NotFoundException(`Tontine not found`);
    }

    return tontine;
  }

  @Patch(':id/select-tontine')
  @Roles(Role.TONTINARD)
  setSelectedTontine(@Param('id') id: string, @Req() req: any) {
    const user = req.user;
    return this.tontineService.setSelectedTontine(+id, user.username);
  }

  @Post(':id/close')
  @Roles(Role.PRESIDENT)
  closeTontine(@Param('id') id: string, @Req() req: any) {
    return this.tontineService.closeTontine(+id, req.user.username);
  }

  @Get(':id/closure-summary')
  @Roles(Role.TONTINARD)
  getClosureSummary(@Param('id') id: string, @Req() req: any) {
    return this.tontineService.getClosureSummary(+id, req.user.username);
  }

  @Post(':id/restart')
  @Roles(Role.PRESIDENT)
  restartTontine(
    @Param('id') id: string,
    @Body() restartTontineDto: RestartTontineDto,
  ) {
    return this.tontineService.restartTontine(+id, restartTontineDto);
  }

  @Get('member/:username')
  @SkipTontineContext()
  @Roles(Role.TONTINARD)
  async findByMember(
    @Param('username') username: string,
    @Req() req: any,
  ): Promise<Tontine[]> {
    if (req.user?.username !== username) {
      throw new ForbiddenException(
        'Vous ne pouvez consulter que vos propres tontines.',
      );
    }

    const tontines = await this.tontineService.findByMember(username);

    if (tontines.length === 0) {
      throw new NotFoundException(`Tontine not found`);
    }

    return tontines;
  }

  @Patch(':id')
  @Roles(Role.PRESIDENT)
  update(@Param('id') id: string, @Body() updateTontineDto: UpdateTontineDto) {
    return this.tontineService.update(+id, updateTontineDto);
  }

  @Patch(':id/config')
  @Roles(Role.PRESIDENT)
  updateConfig(
    @Param('id') id: string,
    @Body() updateConfigDto: CreateConfigTontineDto
  ) {
    return this.tontineService.updateConfig(+id, updateConfigDto);
  }

  @Get(':id/config/part-order')
  @Roles(Role.TONTINARD)
  getPartOrder(@Param('id') id: string) {
    return this.tontineService.getPartOrder(+id);
  }

  @Post(':id/config/part-order')
  @Roles(Role.PRESIDENT)
  createPartOrder(@Param('id') tontineId: string, @Body() data: PartOrderDto) {
    return this.tontineService.createPartOrder(+tontineId, data);
  }

  @Patch(':id/config/part-order/:partOrderId')
  @Roles(Role.PRESIDENT)
  updatePartOrder(@Param('id') tontineId: string, @Param('partOrderId') partOrderId: string, @Body() data: PartOrderDto) {
    return this.tontineService.updatePartOrder(+tontineId, +partOrderId, data);
  }

  @Delete(':id/config/part-order/:partOrderId')
  @Roles(Role.PRESIDENT)
  deletePartOrder(@Param('id') tontineId: string, @Param('partOrderId') partOrderId: string) {
    return this.tontineService.deletePartOrder(+tontineId, +partOrderId);
  }

  @Patch(':id/member')
  @Roles(Role.PRESIDENT)
  addMember(@Param('id') id: string, @Body() data: { memberId: number }) {
    console.log("addMember", id, data);
    return this.tontineService.addMember(+id, data.memberId);
  }

  @Post(':id/member')
  @Roles(Role.PRESIDENT)
  addMemberFromScratch(@Param('id') id: string, @Body() data: CreateMemberDto) {
    return this.tontineService.addMemberFromScratch(+id, data);
  }

  @Delete(':id/member/:memberId')
  @Roles(Role.PRESIDENT)
  removeMember(@Param('id') id: string, @Param('memberId') memberId: string) {
    return this.tontineService.removeMember(+id, +memberId);
  }

  /** Exclut le membre et garde le motif, visible du bureau seulement. */
  @Post(':id/member/:memberId/exclude')
  @Roles(Role.PRESIDENT)
  excludeMember(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: MemberReportReasonDto,
    @Req() req: any,
  ) {
    return this.memberReportService.exclude(
      +id,
      +memberId,
      dto,
      req.user.username,
    );
  }

  @Get(':id/member-report')
  @Roles(Role.OFFICE_MANAGER)
  getMemberReports(@Param('id') id: string) {
    return this.memberReportService.findAll(+id);
  }

  @Post(':id/member-report')
  @Roles(Role.OFFICE_MANAGER)
  createMemberReport(
    @Param('id') id: string,
    @Body() dto: CreateMemberReportDto,
    @Req() req: any,
  ) {
    return this.memberReportService.create(
      +id,
      dto.memberId,
      dto,
      req.user.username,
    );
  }

  /** Avant un ajout : ce compte est-il signalé ailleurs ? Nombre d'essais limité. */
  @Get(':id/member-warning/:username')
  @Roles(Role.PRESIDENT)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  getMemberWarning(
    @Param('id') id: string,
    @Param('username') username: string,
    @Req() req: any,
  ) {
    return this.memberReportService.findWarning(
      +id,
      username,
      req.user.username,
    );
  }

  @Patch(':id/member-report/:reportId/maintain')
  @Roles(Role.OFFICE_MANAGER)
  maintainMemberReport(
    @Param('id') id: string,
    @Param('reportId') reportId: string,
    @Req() req: any,
  ) {
    return this.memberReportService.maintain(
      +id,
      +reportId,
      req.user.username,
    );
  }

  /** Retire le signalement : la ligne reste en base. */
  @Delete(':id/member-report/:reportId')
  @Roles(Role.OFFICE_MANAGER)
  withdrawMemberReport(
    @Param('id') id: string,
    @Param('reportId') reportId: string,
    @Req() req: any,
  ) {
    return this.memberReportService.withdraw(
      +id,
      +reportId,
      req.user.username,
    );
  }

  @Patch(':id/member/:memberId/roles')
  @Roles(Role.PRESIDENT)
  updateMemberRoles(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() updateMemberRolesDto: UpdateMemberRolesDto,
  ) {
    return this.tontineService.updateMemberRoles(
      +id,
      +memberId,
      updateMemberRolesDto.roles,
    );
  }

  /** Désactive la tontine : aucune ligne n'est effacée en base. */
  @Delete(':id')
  @Roles(Role.PRESIDENT)
  deactivate(@Param('id') id: string, @Req() req: any) {
    return this.tontineService.deactivate(+id, req.user.username);
  }

  @Get(':id/rapport')
  @Roles(Role.TONTINARD)
  async getRapports(@Param('id') id: string, @Req() req: any) {
    return this.tontineService.getRapports(+id, req.user.username);
  }

  @Post(':id/rapport')
  @Roles(Role.ACCOUNT_MANAGER)
  async createRapport(
    @Req() req: any,
    @Param('id') id: string,
    @Body() rapport: CreateMeetingRapportDto
  ) {
    const originalName = rapport.attachmentFilename ?? 'fichier';
    rapport.attachmentFilename = undefined;
    if (rapport.attachment) {
      rapport.attachmentFilename = await saveRapportFile(
        originalName,
        Buffer.from(rapport.attachment, 'base64'),
      );
    }

    return this.tontineService.createRapport(+id, req.user.username, rapport);
  }

  @Patch(':id/rapport/:rapportId')
  @Roles(Role.ACCOUNT_MANAGER)
  updateRapport(
    @Param('id') id: string,
    @Param('rapportId') rapportId: string,
    @Body() rapport: CreateMeetingRapportDto,
    @Req() req: any,
  ) {
    return this.tontineService.updateRapport(
      +id,
      +rapportId,
      rapport,
      req.user.username,
    );
  }

  @Delete(':id/rapport/:rapportId')
  @Roles(Role.ACCOUNT_MANAGER)
  deleteRapport(
    @Param('id') id: string,
    @Param('rapportId') rapportId: string,
    @Req() req: any,
  ) {
    return this.tontineService.removeRapport(+id, +rapportId, req.user.username);
  }

  @Get(':id/rapport/:rapportId/attachment')
  @Roles(Role.TONTINARD)
  async getAttachment(
    @Param('id') id: string,
    @Param('rapportId') rapportId: string,
    @Req() req: any,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const rapport = await this.tontineService.getRapport(
      +id,
      +rapportId,
      req.user.username,
    );
    if (!rapport?.attachmentFilename) {
      throw new NotFoundException('Rapport not found');
    }
    const file = fs.readFileSync(
      `${RAPPORT_UPLOAD_DIR}${basename(rapport.attachmentFilename)}`
    );
    res.header(
      'Content-Disposition',
      attachmentDisposition(rapport.attachmentFilename),
    );
    return file;
  }

  @Get(':id/sanction')
  @Roles(Role.TONTINARD)
  getSanctions(@Param('id') id: string, @Req() req: any) {
    return this.tontineService.getSanctions(+id, req.user.username);
  }

  @Post(':id/sanction')
  @Roles(Role.OFFICE_MANAGER)
  async createSanction(
    @Param('id') id: string,
    @Body() sanction: CreateSanctionDto,
    @Req() req: any,
  ) {
    const saved = await this.tontineService.createSanction(+id, sanction);
    await this.memberReportService.syncSanction(
      +id,
      saved.id,
      req.user.username,
    );
    return saved;
  }

  @Patch(':id/sanction/:sanctionId')
  @Roles(Role.OFFICE_MANAGER)
  async updateSanction(
    @Param('id') id: string,
    @Param('sanctionId') sanctionId: string,
    @Body() sanction: any,
    @Req() req: any,
  ) {
    const saved = await this.tontineService.updateSanction(
      +id,
      +sanctionId,
      sanction,
    );
    await this.memberReportService.syncSanction(
      +id,
      +sanctionId,
      req.user.username,
    );
    return saved;
  }

  @Delete(':id/sanction/:sanctionId')
  @Roles(Role.OFFICE_MANAGER)
  async deleteSanction(
    @Param('id') id: string,
    @Param('sanctionId') sanctionId: string,
    @Req() req: any,
  ) {
    const removed = await this.tontineService.removeSanction(
      +id,
      +sanctionId,
      req.user.username,
    );
    await this.memberReportService.syncSanction(
      +id,
      +sanctionId,
      req.user.username,
    );
    return removed;
  }

  // Deposist part
  @Get(':id/members/contributions')
  @Roles(Role.ACCOUNT_MANAGER)
  getMembersContributions(@Param('id') id: string, @Req() req: any) {
    return this.tontineService.getMembersContributions(+id, req.user.username);
  }

  @Get(':id/deposit')
  @Roles(Role.TONTINARD)
  getDeposit(
    @Param('id') id: string,
    @Query() query: GetDepositsQueryDto,
    @Req() req: any,
  ) {
    return this.tontineService.getDeposits(+id, req.user.username, query);
  }

  @Post(':id/deposit')
  @Roles(Role.TONTINARD)
  createDeposit(
    @Param('id') id: string,
    @Body() createDepositDto: CreateDepositDto,
    @Req() req: any
  ) {
    // Rôles dans cette tontine (RolesGuard), pas le rôle global du compte.
    const status = canManageDeposits(req.tontineRoles)
      ? StatusDeposit.APPROVED
      : StatusDeposit.PENDING;
    return this.tontineService.createDeposit(+id, createDepositDto, status, req.user);
  }

  @Patch(':id/deposit/:depositId')
  @Roles(Role.TONTINARD)
  updateDeposit(
    @Param('id') id: string,
    @Param('depositId') depositId: string,
    @Body() createDepositDto: CreateDepositDto,
    @Req() req: any
  ) {
    return this.tontineService.updateDeposit(
      +id,
      +depositId,
      createDepositDto,
      req.user,
      canManageDeposits(req.tontineRoles),
    );
  }

  /** Valider ou rejeter un versement. */
  @Patch(':id/deposit/:depositId/status')
  @Roles(Role.ACCOUNT_MANAGER)
  updateDepositStatus(
    @Param('id') id: string,
    @Param('depositId') depositId: string,
    @Body() dto: UpdateDepositStatusDto,
    @Req() req: any,
  ) {
    return this.tontineService.updateDepositStatus(
      +id,
      +depositId,
      dto.status,
      req.user,
    );
  }

  @Get(':id/distribution')
  @Roles(Role.TONTINARD)
  getDistributions(@Param('id') id: string, @Req() req: any) {
    return this.tontineService.getDistributions(+id, req.user.username);
  }

  @Post(':id/distribution')
  @Roles(Role.ACCOUNT_MANAGER)
  createDistribution(
    @Param('id') id: string,
    @Body() dto: CreatePotDistributionDto,
    @Req() req: any,
  ) {
    return this.tontineService.createDistribution(+id, dto, req.user);
  }

  /** Réservé au bénéficiaire : vérifié par le service. */
  @Patch(':id/distribution/:distributionId/confirm')
  @Roles(Role.TONTINARD)
  confirmDistribution(
    @Param('id') id: string,
    @Param('distributionId') distributionId: string,
    @Req() req: any,
  ) {
    return this.tontineService.confirmDistribution(
      +id,
      +distributionId,
      req.user,
    );
  }

  @Delete(':id/distribution/:distributionId')
  @Roles(Role.ACCOUNT_MANAGER)
  deleteDistribution(
    @Param('id') id: string,
    @Param('distributionId') distributionId: string,
    @Req() req: any,
  ) {
    return this.tontineService.removeDistribution(
      +id,
      +distributionId,
      req.user,
    );
  }

  @Delete(':id/deposit/:depositId')
  @Roles(Role.ACCOUNT_MANAGER)
  deleteDeposit(
    @Param('id') id: string,
    @Param('depositId') depositId: string,
    @Req() req: any
  ) {
    return this.tontineService.removeDeposit(+id, +depositId, req.user);
  }

}