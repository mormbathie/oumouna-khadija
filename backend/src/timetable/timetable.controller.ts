import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { TimetableService } from './timetable.service';

const MANAGERS = ['ADMIN', 'DIRECTEUR'];
const READERS = [...MANAGERS, 'CONTROLEUR_PRESENCE', 'ENSEIGNANT', 'OUSTAZ'];
const TEACHER_READERS = [...MANAGERS, 'CONTROLEUR_PRESENCE'];

@ApiTags('Emplois du temps')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('timetable')
export class TimetableController {
  constructor(private readonly service: TimetableService) {}

  @Get('options') @Roles(...READERS)
  options() { return this.service.options(); }

  @Get('class') @Roles(...READERS)
  classTimetable(@Query('kind') kind: string, @Query('id') id: string) { return this.service.classTimetable(kind || 'FR', id); }

  @Get('teacher/:userId') @Roles(...TEACHER_READERS)
  teacherTimetable(@Param('userId') userId: string) { return this.service.teacherTimetable(userId); }

  @Get('me') @Roles('ENSEIGNANT', 'OUSTAZ')
  me(@CurrentUser() actor: any) { return this.service.myTimetable(actor); }

  @Post('slots') @Roles(...MANAGERS)
  createSlot(@Body() body: any, @CurrentUser() actor: any) { return this.service.createSlot(body, actor); }

  @Patch('slots/:id') @Roles(...MANAGERS)
  updateSlot(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.service.updateSlot(id, body, actor); }

  @Delete('slots/:id') @Roles(...MANAGERS)
  deleteSlot(@Param('id') id: string, @CurrentUser() actor: any) { return this.service.deleteSlot(id, actor); }
}
