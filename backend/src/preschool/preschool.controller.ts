import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { PreschoolService } from './preschool.service';

// Teachers only see their own preschool classes; the gate (presence officer) handles pick-ups.
const STAFF = ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT'];
const GATE = [...STAFF, 'CONTROLEUR_PRESENCE'];

@ApiTags('Préscolaire')
@RequireFeature('preschool')
@Controller('preschool')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class PreschoolController {
  constructor(private readonly service: PreschoolService) {}

  @Get('pupils') @Roles(...STAFF) @ApiOperation({ summary: 'Élèves de petite, moyenne et grande section' })
  pupils(@Query() query: any, @CurrentUser() user: any) { return this.service.pupils(query, user); }

  @RequireFeature('preschool.pickups') @Get('pickups/board') @Roles(...GATE) @ApiOperation({ summary: 'Sorties du jour : qui peut récupérer chaque enfant, qui l’a récupéré' })
  board(@Query('date') date: string | undefined, @Query('classroomId') classroomId: string | undefined, @CurrentUser() user: any) { return this.service.board(date, classroomId, user); }

  @RequireFeature('preschool.pickups') @Post('pickups') @Roles(...GATE) @ApiOperation({ summary: 'Enregistrer qui a récupéré l’enfant' })
  logPickup(@Body() body: any, @CurrentUser() user: any) { return this.service.logPickup(body, user); }

  @RequireFeature('preschool.pickups') @Get('pickup-persons/:studentId') @Roles(...GATE)
  persons(@Param('studentId') studentId: string, @CurrentUser() user: any) { return this.service.persons(studentId, user); }

  @RequireFeature('preschool.pickups') @Post('pickup-persons') @Roles(...STAFF) @ApiOperation({ summary: 'Ajouter une personne autorisée à récupérer l’enfant' })
  createPerson(@Body() body: any, @CurrentUser() user: any) { return this.service.createPerson(body, user); }

  @RequireFeature('preschool.pickups') @Patch('pickup-persons/:id') @Roles(...STAFF)
  updatePerson(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) { return this.service.updatePerson(id, body, user); }

  @RequireFeature('preschool.diary') @Get('diary') @Roles(...STAFF) @ApiOperation({ summary: 'Cahier de liaison d’un jour' })
  diary(@Query('date') date: string | undefined, @Query('classroomId') classroomId: string | undefined, @CurrentUser() user: any) { return this.service.diary(date, classroomId, user); }

  @RequireFeature('preschool.diary') @Put('diary') @Roles(...STAFF)
  saveDiary(@Body() body: any, @CurrentUser() user: any) { return this.service.saveDiary(body, user); }

  @RequireFeature('preschool.diary') @Get('parent') @Roles('PARENT') @ApiOperation({ summary: 'Espace parents : cahier de liaison et personnes autorisées' })
  forParent(@CurrentUser() user: any) { return this.service.forParent(user); }

  @RequireFeature('preschool.health') @Put('health/:studentId') @Roles(...STAFF) @ApiOperation({ summary: 'Allergies, traitement, contact d’urgence' })
  updateHealth(@Param('studentId') studentId: string, @Body() body: any, @CurrentUser() user: any) { return this.service.updateHealthProfile(studentId, body, user); }

  @RequireFeature('preschool.health') @Get('health-logs') @Roles(...STAFF)
  healthLogs(@Query('studentId') studentId: string | undefined, @CurrentUser() user: any) { return this.service.healthLogs(studentId, user); }

  @RequireFeature('preschool.health') @Post('health-logs') @Roles(...STAFF) @ApiOperation({ summary: 'Passage à l’infirmerie' })
  createHealthLog(@Body() body: any, @CurrentUser() user: any) { return this.service.createHealthLog(body, user); }
}
