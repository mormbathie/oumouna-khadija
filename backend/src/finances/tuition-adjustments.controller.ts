import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { TuitionAdjustmentsService } from './tuition-adjustments.service';

@ApiTags('Mensualités')
@Controller('finances')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class TuitionAdjustmentsController {
  constructor(private readonly service: TuitionAdjustmentsService) {}

  @Post('students/:id/class-change') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Changer de classe en cours d’année : nouveau tarif à partir d’un mois (aperçu avec preview)' })
  changeClass(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) {
    return this.service.changeClass(id, { classroomId: body?.classroomId, fromMonth: body?.fromMonth, adjustRegistration: body?.adjustRegistration === true, preview: body?.preview === true, version: body?.version }, actor);
  }

  @Get('students/:id/missing-months') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Mois passés et mois en cours sans mensualité, avec la raison des autres mois' })
  missing(@Param('id') id: string) { return this.service.missingMonths(id); }

  @Post('students/:id/missing-months') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Créer les mensualités manquantes cochées' })
  generate(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.service.generateMissing(id, body, actor); }

  @Patch('students/:id/entry-date') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Corriger la date d’entrée à l’école de l’année (motif obligatoire)' })
  entryDate(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.service.setEntryDate(id, body, actor); }

  @Get('late-entries') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Élèves saisis en retard : entrée enregistrée après le premier mois de l’année' })
  lateEntries(@Query('since') since?: string) { return this.service.lateEntries({ since }); }

  @Post('late-entries') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Corriger la date d’entrée et créer les mensualités manquantes (aperçu avec preview)' })
  fixLateEntries(@Body() body: any, @CurrentUser() actor: any) { return this.service.fixLateEntries(body, actor); }
}
