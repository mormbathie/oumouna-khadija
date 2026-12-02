import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MonthlyBillingService } from './monthly-billing.service';

@ApiTags('Mensualités')
@Controller('finances/monthly-billing')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class MonthlyBillingController {
  constructor(private readonly service: MonthlyBillingService) {}

  @Get() @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Réglages et historique de la génération des mensualités' })
  settings() { return this.service.settings(); }

  @Put('settings') @Roles('ADMIN')
  @ApiOperation({ summary: 'Jour de génération automatique et jour d’échéance' })
  save(@Body() body: { day?: number; dueDay?: number }, @CurrentUser() actor: any) { return this.service.saveSettings(body, actor); }

  @Post('generate') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Générer les mensualités d’un mois pour toutes les classes (aperçu possible)' })
  generate(@Body() body: { billingMonth?: string; dueDate?: string; preview?: boolean }, @CurrentUser() actor: any) {
    return this.service.generateAll({ billingMonth: body.billingMonth, dueDate: body.dueDate, preview: body.preview === true }, actor);
  }
}
