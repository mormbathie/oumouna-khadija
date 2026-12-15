import { Body, Controller, Get, Param, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { ApeService } from './ape.service';

// The association's board (and the administrator) manage its cash; the direction only consults it,
// parents see the contribution of their own children; nobody else has access.
const READERS = ['ASSOCIATION_PARENTS', 'ADMIN', 'DIRECTEUR'];
const WRITERS = ['ASSOCIATION_PARENTS', 'ADMIN'];

@ApiTags('Association des parents')
@RequireFeature('ape')
@Controller('ape')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class ApeController {
  constructor(private readonly service: ApeService) {}

  @Get() @Roles(...READERS) @ApiOperation({ summary: 'Familles, cotisations du mois choisi (month=2026-11) et caisse de l’APE pour une année' })
  summary(@Query('academicYearId') academicYearId?: string, @Query('month') month?: string, @CurrentUser() user?: any) { return this.service.summary(academicYearId, month, user); }

  @Get('parents') @Roles(...READERS) @ApiOperation({ summary: 'Liste des parents et tuteurs des élèves inscrits (nom, lien, téléphones, enfants et classes)' })
  parents(@Query('academicYearId') academicYearId?: string) { return this.service.directory(academicYearId); }

  @Get('parents/export') @Roles(...READERS)
  async exportParents(@Query('academicYearId') academicYearId: string | undefined, @Res() response: Response) {
    const file = await this.service.directoryWorkbook(academicYearId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="parents-d-eleves.xlsx"');
    response.send(file);
  }

  @Get('mine') @Roles('PARENT') @ApiOperation({ summary: 'Parent : cotisation APE de chacun de ses enfants (lecture seule)' })
  mine(@CurrentUser() user: any) { return this.service.forParent(user); }

  @Put('amount') @Roles(...WRITERS) @ApiOperation({ summary: 'Montants mensuels (par élève, par parent) et premier mois des cotisations' })
  setAmount(@Body() body: any, @CurrentUser() actor: any) { return this.service.setAmount(body, actor); }

  @Post('contributions') @Roles(...WRITERS) @ApiOperation({ summary: 'Encaisser la cotisation des enfants choisis d’une famille pour un ou plusieurs mois' })
  contribute(@Body() body: any, @CurrentUser() actor: any) { return this.service.createContribution(body, actor); }

  @Post('contributions/batch') @Roles(...WRITERS) @ApiOperation({ summary: 'Encaissement en lot : tout ce que doivent les familles choisies pour les mois choisis (un reçu par famille)' })
  contributeBatch(@Body() body: any, @CurrentUser() actor: any) { return this.service.createBatch(body, actor); }

  @Get('collectors') @Roles(...READERS) @ApiOperation({ summary: 'Membres du bureau qui encaissent les cotisations' })
  collectors() { return this.service.collectors(); }

  @Put('assignments') @Roles(...WRITERS) @ApiOperation({ summary: 'Mettre des familles sur la liste d’un membre du bureau (collectorId vide : retirer de toute liste)' })
  assign(@Body() body: any, @CurrentUser() actor: any) { return this.service.assign(body, actor); }

  @Post('assignments/distribute') @Roles(...WRITERS) @ApiOperation({ summary: 'Répartir les familles à parts égales entre les membres du bureau (ordre alphabétique) ; preview=true : aperçu' })
  distribute(@Body() body: any, @CurrentUser() actor: any) { return this.service.distribute(body, actor); }

  @Post('contributions/:id/cancel') @Roles(...WRITERS)
  cancelContribution(@Param('id') id: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.service.cancelContribution(id, body.reason, actor); }

  @Post('entries') @Roles(...WRITERS) @ApiOperation({ summary: 'Dépense ou autre entrée de l’APE' })
  createEntry(@Body() body: any, @CurrentUser() actor: any) { return this.service.createEntry(body, actor); }

  @Post('entries/:id/cancel') @Roles(...WRITERS)
  cancelEntry(@Param('id') id: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.service.cancelEntry(id, body.reason, actor); }

  @Get('export') @Roles(...READERS)
  async export(@Query('academicYearId') academicYearId: string | undefined, @Res() response: Response) {
    const file = await this.service.workbook(academicYearId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="association-des-parents.xlsx"');
    response.send(file);
  }
}
