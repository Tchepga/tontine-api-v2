import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Req,
  Query,
  ForbiddenException,
} from '@nestjs/common';
import { LoanService } from './loan.service';
import { CreateLoanDto } from './dto/create-loan.dto';
import { UpdateLoanDto } from './dto/update-loan.dto';
import { RolesGuard } from 'src/authentification/entities/roles/roles.guard';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { Roles } from 'src/authentification/entities/roles/roles.decorator';

@Controller('loan')
@UseGuards(RolesGuard)
@Roles(Role.TONTINARD)
export class LoanController {
  constructor(private readonly loanService: LoanService) {}

  @Post()
  create(@Body() createLoanDto: CreateLoanDto, @Req() req) {
    const user = req.user;
    this.assertSameTontine(createLoanDto.tontineId, req.tontineId);
    return this.loanService.create(createLoanDto, user);
  }

  @Get()
  findAll(
    @Query('tontineId') tontineIdQuery: string | undefined,
    @Req() req: any,
  ) {
    if (tontineIdQuery !== undefined) {
      this.assertSameTontine(+tontineIdQuery, req.tontineId);
    }
    return this.loanService.findAll(req.tontineId);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.loanService.findOne(+id, req.tontineId);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateLoanDto: UpdateLoanDto,
    @Req() req: any,
  ) {
    return this.loanService.update(
      +id,
      updateLoanDto,
      req.user,
      req.tontineId,
      req.tontineRoles,
    );
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: any) {
    const user = req.user;
    return this.loanService.remove(
      +id,
      user,
      req.tontineId,
      req.tontineRoles,
    );
  }

  @Patch(':id/vote')
  @Roles(Role.TONTINARD)
  vote(@Param('id') id: string, @Req() req: any) {
    const user = req.user;
    return this.loanService.vote(+id, user, req.tontineId);
  }

  /** La tontine demandée doit être celle dont RolesGuard a vérifié l'accès. */
  private assertSameTontine(requested: number, verified: number) {
    if (requested !== verified) {
      throw new ForbiddenException("Vous n'avez pas accès à cette tontine.");
    }
  }
}
