import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequestsService } from './requests.service';

// Every member of the school staff (not the parents) can ask the direction.
const STAFF = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS'];

@ApiTags('Demandes à la direction')
@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class RequestsController {
  constructor(private readonly service: RequestsService) {}

  @Get() @Roles(...STAFF) @ApiOperation({ summary: 'Demandes (toutes pour la direction, les siennes pour les autres)' })
  list(@CurrentUser() user: any, @Query('status') status?: string) { return this.service.list(user, status); }

  @Post() @Roles(...STAFF) @ApiOperation({ summary: 'Faire une demande à la direction' })
  create(@CurrentUser() user: any, @Body() body: any) { return this.service.create(user, body); }

  @Post(':id/decision') @Roles('ADMIN', 'DIRECTEUR') @ApiOperation({ summary: 'Accepter ou refuser une demande' })
  decide(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) { return this.service.decide(user, id, body); }

  @Post(':id/cancel') @Roles(...STAFF) @ApiOperation({ summary: 'Retirer sa demande tant qu’elle est en attente' })
  cancel(@CurrentUser() user: any, @Param('id') id: string) { return this.service.cancel(user, id); }
}
