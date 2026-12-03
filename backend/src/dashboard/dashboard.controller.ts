import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

@ApiTags('Tableau de Bord / Statistiques')
@Controller('dashboard')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('summary')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Indicateurs clés du tableau de bord (élèves, finances, présences, alertes)' })
  async getSummary(@Query('mode') mode?: string, @Query('start') start?: string, @Query('end') end?: string) {
    return this.dashboardService.getSummary({ mode, start, end });
  }

  @Get('overview')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Évolution mensuelle des encaissements, répartition des élèves, suivis et appel du jour' })
  getOverview() {
    return this.dashboardService.getOverview();
  }
}
