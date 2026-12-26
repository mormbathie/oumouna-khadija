import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Term } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ArabicClassesService } from './arabic-classes.service';
import type { ArabicClassInput } from './arabic-classes.service';
import { ArabicClassGroupsService } from './arabic-class-groups.service';
import type { GroupInput } from '../classes/class-groups.service';

const DIRECTION = ['ADMIN', 'DIRECTEUR'];
const TEACHERS = [...DIRECTION, 'ENSEIGNANT', 'OUSTAZ'];

@ApiTags('Classes d’arabe')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('arabic-classes')
export class ArabicClassesController {
  constructor(private readonly service: ArabicClassesService, private readonly groups: ArabicClassGroupsService) {}

  @Get() @Roles(...TEACHERS)
  list(@CurrentUser() user: any) { return this.service.list(user); }

  @Get('teachers') @Roles(...DIRECTION)
  teachers() { return this.service.teachers(); }

  @Get('pupils') @Roles(...DIRECTION)
  pupils() { return this.service.pupils(); }

  @Post() @Roles(...DIRECTION)
  create(@Body() body: ArabicClassInput, @CurrentUser() user: any) { return this.service.create(body, user); }

  @Put(':id') @Roles(...DIRECTION)
  update(@Param('id') id: string, @Body() body: ArabicClassInput, @CurrentUser() user: any) { return this.service.update(id, body, user); }

  @Delete(':id') @Roles(...DIRECTION)
  remove(@Param('id') id: string, @CurrentUser() user: any) { return this.service.remove(id, user); }

  @Put(':id/students') @Roles(...DIRECTION)
  setStudents(@Param('id') id: string, @Body() body: { studentIds?: string[] }, @CurrentUser() user: any) { return this.service.setStudents(id, body?.studentIds || [], user); }

  // Groups inside an Arabic class (girls / boys…), each led by its own teacher: set by the direction.
  @Get(':id/groups') @Roles(...DIRECTION)
  groupsOf(@Param('id') id: string) { return this.groups.overview(id); }

  @Put(':id/groups') @Roles(...DIRECTION)
  saveGroups(@Param('id') id: string, @Body() body: { groups?: GroupInput[] }, @CurrentUser() user: any) { return this.groups.save(id, body, user); }

  @Post(':id/groups/split-by-gender') @Roles(...DIRECTION)
  splitGroups(@Param('id') id: string, @CurrentUser() user: any) { return this.groups.splitByGender(id, user); }

  @Put(':id/groups/assign') @Roles(...DIRECTION)
  assignGroup(@Param('id') id: string, @Body() body: { enrollmentIds?: string[]; groupId?: string | null }, @CurrentUser() user: any) { return this.groups.assign(id, body, user); }

  @Get(':id') @Roles(...TEACHERS)
  get(@Param('id') id: string, @CurrentUser() user: any) { return this.service.get(id, user); }

  @Get(':id/attendance') @Roles(...TEACHERS)
  attendance(@Param('id') id: string, @Query('date') date: string, @CurrentUser() user: any) { return this.service.attendanceSheet(id, date, user); }

  @Post(':id/attendance') @Roles(...TEACHERS)
  saveAttendance(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) { return this.service.saveAttendance(id, body, user); }

  @Get(':id/subjects') @Roles(...TEACHERS)
  subjects(@Param('id') id: string, @CurrentUser() user: any) { return this.service.subjects(id, user); }

  @Get(':id/marks') @Roles(...TEACHERS)
  marks(@Param('id') id: string, @Query() query: any, @CurrentUser() user: any) { return this.service.markSheet(id, query, user); }

  @Post(':id/marks') @Roles(...TEACHERS)
  recordMarks(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) { return this.service.recordMarks(id, body, user); }

  @Get(':id/lock') @Roles(...TEACHERS)
  lockState(@Param('id') id: string, @Query('term') term: Term, @CurrentUser() user: any) { return this.service.lockState(id, term, user); }

  @Post(':id/lock') @Roles(...DIRECTION)
  setLock(@Param('id') id: string, @Body() body: { term: Term; locked: boolean }, @CurrentUser() user: any) { return this.service.setLock(id, body?.term, Boolean(body?.locked), user); }

  @Post(':id/report-cards') @Roles(...DIRECTION)
  generate(@Param('id') id: string, @Body() body: { term: string }, @CurrentUser() user: any) { return this.service.generateReportCards(id, body?.term, user); }

  @Get(':id/report-cards') @Roles(...TEACHERS)
  reportCards(@Param('id') id: string, @Query('term') term: string, @CurrentUser() user: any) { return this.service.reportCards(id, term, user); }

  @Get(':id/report-cards/:studentId') @Roles(...TEACHERS)
  reportCard(@Param('id') id: string, @Param('studentId') studentId: string, @Query('term') term: string, @CurrentUser() user: any) { return this.service.reportCardDetails(id, studentId, term, user); }
}
