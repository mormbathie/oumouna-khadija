import { Body, Controller, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { CashbookService } from './cashbook.service';

@ApiTags('Dépenses et autres mouvements')
@RequireFeature('cashbook')
@Controller('cashbook')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class CashbookController {
  constructor(private readonly service: CashbookService) {}

  @Get('meta') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  meta() { return this.service.meta(); }

  @Get('categories') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  categories() { return this.service.categories(); }

  @Post('categories') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Créer une catégorie et ses champs de formulaire' })
  createCategory(@Body() body: any, @CurrentUser() actor: any) { return this.service.createCategory(body, actor); }

  @Patch('categories/:id') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Renommer, modifier les champs ou archiver une catégorie' })
  updateCategory(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.service.updateCategory(id, body, actor); }

  @Get('entries') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  entries(@Query() query: any) { return this.service.entries(query); }

  @Post('entries') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Enregistrer une dépense ou une entrée d’argent' })
  createEntry(@Body() body: any, @CurrentUser() actor: any) { return this.service.createEntry(body, actor); }

  @Patch('entries/:id') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Corriger une opération (les anciennes valeurs restent dans l’historique)' })
  updateEntry(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.service.updateEntry(id, body, actor); }

    @Post('entries/:id/cancel') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Annuler une opération (avec motif ; elle reste visible)' })
  cancel(@Param('id') id: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.service.cancelEntry(id, body.reason, actor); }

  @Get('export') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Mouvements de la période au format Excel' })
  async export(@Query() query: any, @Res() response: Response) {
    const file = await this.service.workbook(query);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="depenses-et-mouvements.xlsx"');
    response.send(file);
  }
}
