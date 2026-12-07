import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequestsService } from './requests.service';

// Everyone asks (the direction or one account); the parents only the administration.
const STAFF = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT'];

@ApiTags('Demandes')
@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class RequestsController {
  constructor(private readonly service: RequestsService) {}

  @Get() @Roles(...STAFF) @ApiOperation({ summary: 'Demandes (toutes pour la direction, les siennes pour les autres)' })
  list(@CurrentUser() user: any, @Query('status') status?: string) { return this.service.list(user, status); }

  @Get('recipients') @Roles(...STAFF) @ApiOperation({ summary: 'À qui adresser une demande (la direction et les comptes visibles)' })
  recipients(@CurrentUser() user: any) { return this.service.recipients(user); }

  @Post() @Roles(...STAFF) @ApiOperation({ summary: 'Faire une demande à la direction ou à une personne' })
  create(@CurrentUser() user: any, @Body() body: any) { return this.service.create(user, body); }

  @Post(':id/decision') @Roles(...STAFF) @ApiOperation({ summary: 'Accepter ou refuser une demande (la direction, ou la personne à qui elle est adressée)' })
  decide(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) { return this.service.decide(user, id, body); }

  @Post(':id/cancel') @Roles(...STAFF) @ApiOperation({ summary: 'Retirer sa demande tant qu’elle est en attente' })
  cancel(@CurrentUser() user: any, @Param('id') id: string) { return this.service.cancel(user, id); }
}
