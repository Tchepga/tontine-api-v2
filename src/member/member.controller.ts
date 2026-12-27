import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CreateMemberDto } from './dto/create-member.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { MemberService } from './member.service';
import { validateEmail } from 'src/shared/utilities/custom-validator';
import { RolesGuard } from 'src/authentification/entities/roles/roles.guard';
import { Roles } from 'src/authentification/entities/roles/roles.decorator';
import { Role } from 'src/authentification/entities/roles/roles.enum';
import { Public } from 'src/authentification/entities/public.decorator';
import { SkipTontineContext } from 'src/authentification/entities/roles/skip-tontine-context.decorator';

@Controller('member')
@UseGuards(RolesGuard)
export class MemberController {
  constructor(private readonly memberService: MemberService) {}

  @Post()
  @Roles(Role.PRESIDENT)
  create(@Body() createMemberDto: CreateMemberDto) {
    return this.validateAndCreate(createMemberDto);
  }

  @Post('/register-president')
  @Public()
  registerPresident(@Body() createMemberDto: CreateMemberDto) {
    createMemberDto.roles = [Role.PRESIDENT];
    return this.validateAndCreate(createMemberDto);
  }

  @Get()
  @SkipTontineContext()
  @Roles(Role.TONTINARD)
  findOne(@Req() req: any) {
    const { user } = req;
    if (!user) {
      throw new UnauthorizedException('Need to be logged in');
    }
    return this.memberService.findByUsername(user.username);
  }

  /** Suppression définitive de son propre compte (exigence App Store / Play). */
  @Post('/delete-account')
  @SkipTontineContext()
  @Roles(Role.TONTINARD)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  deleteAccount(@Req() req: any, @Body() dto: DeleteAccountDto) {
    return this.memberService.deleteAccount(req.user.username, dto.password);
  }

  /** Mise à jour de son propre profil. */
  @Patch()
  @SkipTontineContext()
  @Roles(Role.TONTINARD)
  async updateMe(@Req() req: any, @Body() updateMemberDto: UpdateMemberDto) {
    const me = await this.memberService.findByUsername(req.user.username);
    if (!me) {
      throw new NotFoundException('Membre introuvable');
    }
    return this.validateAndUpdate(me.id, updateMemberDto);
  }

  @Patch(':id')
  @SkipTontineContext()
  @Roles(Role.TONTINARD)
  async update(
    @Param('id') id: string,
    @Req() req: any,
    @Body() updateMemberDto: UpdateMemberDto,
  ) {
    const me = await this.memberService.findByUsername(req.user.username);
    if (!me || me.id !== +id) {
      throw new ForbiddenException(
        'Vous ne pouvez modifier que votre propre profil.',
      );
    }
    return this.validateAndUpdate(me.id, updateMemberDto);
  }

  @Delete(':id')
  @Roles(Role.PRESIDENT)
  async remove(@Param('id') id: string, @Req() req: any) {
    await this.memberService.assertBelongsToTontine(+id, req.tontineId);
    return this.memberService.remove(+id);
  }

  @Get('/username/:username')
  @Roles(Role.PRESIDENT)
  findByUsername(@Param('username') username: string) {
    return this.memberService.findByUsername(username);
  }

  private validateAndUpdate(id: number, updateMemberDto: UpdateMemberDto) {
    if (updateMemberDto.email && !validateEmail(updateMemberDto.email.trim())) {
      throw new BadRequestException('Email invalide');
    }
    return this.memberService.update(id, updateMemberDto);
  }

  private validateAndCreate(createMemberDto: CreateMemberDto) {
    if (createMemberDto.email && !validateEmail(createMemberDto.email.trim())) {
      throw new BadRequestException('Email invalide');
    }
    return this.memberService.create(createMemberDto);
  }
}
