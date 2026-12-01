import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { FeeGridService } from './fee-grid.service';

@ApiTags('Grille tarifaire')
@Controller('fee-grid')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class FeeGridController {
  constructor(private readonly service: FeeGridService) {}

  @Get()
  @ApiOperation({ summary: 'Grille tarifaire de chaque programme (lecture pour tout utilisateur connecté)' })
  list() { return this.service.list(); }

  @Put(':program') @Roles('ADMIN')
  @ApiOperation({ summary: 'Enregistrer la grille tarifaire d’un programme' })
  save(@Param('program') program: string, @Body() body: { lines: any[] }, @CurrentUser() actor: any) { return this.service.save(program, body, actor); }
}
