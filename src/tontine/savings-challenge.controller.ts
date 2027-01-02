import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { RolesGuard } from 'src/authentification/entities/roles/roles.guard';
import { TontineIdParam } from 'src/authentification/entities/roles/tontine-id-param.decorator';
import {
  CheckSavingsStepDto,
  CreateSavingsChallengeDto,
} from './dto/savings-challenge.dto';
import { SavingsChallengeService } from './savings-challenge.service';

/** Chaque réponse contient tous les défis à jour. */
@UseGuards(RolesGuard)
@TontineIdParam('id')
@Controller('tontine/:id/savings-challenge')
export class SavingsChallengeController {
  constructor(private readonly challenges: SavingsChallengeService) {}

  @Get()
  @Roles(Role.TONTINARD)
  findAll(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.challenges.findAll(id, req.user.username);
  }

  @Post()
  @Roles(Role.OFFICE_MANAGER)
  create(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateSavingsChallengeDto,
    @Req() req: any,
  ) {
    return this.challenges.create(id, dto, req.user.username);
  }

  @Patch(':challengeId/stop')
  @Roles(Role.OFFICE_MANAGER)
  stop(
    @Param('id', ParseIntPipe) id: number,
    @Param('challengeId', ParseIntPipe) challengeId: number,
    @Req() req: any,
  ) {
    return this.challenges.stop(id, challengeId, req.user.username);
  }

  @Post(':challengeId/participation')
  @Roles(Role.TONTINARD)
  join(
    @Param('id', ParseIntPipe) id: number,
    @Param('challengeId', ParseIntPipe) challengeId: number,
    @Req() req: any,
  ) {
    return this.challenges.join(id, challengeId, req.user.username);
  }

  @Delete(':challengeId/participation')
  @Roles(Role.TONTINARD)
  leave(
    @Param('id', ParseIntPipe) id: number,
    @Param('challengeId', ParseIntPipe) challengeId: number,
    @Req() req: any,
  ) {
    return this.challenges.leave(id, challengeId, req.user.username);
  }

  @Patch(':challengeId/step/:step')
  @Roles(Role.TONTINARD)
  setStep(
    @Param('id', ParseIntPipe) id: number,
    @Param('challengeId', ParseIntPipe) challengeId: number,
    @Param('step', ParseIntPipe) step: number,
    @Body() dto: CheckSavingsStepDto,
    @Req() req: any,
  ) {
    return this.challenges.setStep(
      id,
      challengeId,
      step,
      dto.done,
      req.user.username,
    );
  }
}
