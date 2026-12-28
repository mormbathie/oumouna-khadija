import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ClassesService } from './classes.service';
import type { SubjectInput } from './classes.service';
import { ClassGroupsService } from './class-groups.service';
import type { GroupInput } from './class-groups.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PermissionsService } from '../permissions/permissions.service';

const AMOUNT_FIELDS = ['monthlyTuition', 'registrationFee', 'reenrollmentFee'] as const;
const CLASS_FIELDS = ['name', 'level', 'capacity', 'program', 'academicYearId'] as const;
const has = (body: any, fields: readonly string[]) => fields.some(field => body?.[field] !== undefined);

@ApiTags('Classes & Matières')
@Controller('classes')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class ClassesController {
  constructor(private readonly classesService: ClassesService, private readonly permissions: PermissionsService, private readonly groups: ClassGroupsService) {}

  @Get()
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'OUSTAZ', 'CONTROLEUR_PRESENCE')
  @ApiOperation({ summary: 'Liste des classes avec effectifs' })
  async findAll(@CurrentUser() user: any) {
    return this.classesService.findAll(user);
  }

  @Get('current-year')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'OUSTAZ', 'CONTROLEUR_PRESENCE', 'PARENT')
  currentYear() { return this.classesService.currentYear(); }

  @Get('academic-years')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'OUSTAZ')
  @ApiOperation({ summary: 'Liste des années académiques' })
  async getAcademicYears() {
    return this.classesService.getAcademicYears();
  }

  @Get('subjects')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'OUSTAZ')
  @ApiOperation({ summary: 'Liste des matières enseignées' })
  async getSubjects() {
    return this.classesService.getSubjects();
  }

  @Post('subjects')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Ajouter une matière' })
  async createSubject(@Body() body: SubjectInput, @CurrentUser() user: any) {
    this.permissions.assert(user, 'subjects.manage');
    return this.classesService.createSubject(body);
  }

  @Put('subjects/:id')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Modifier une matière' })
  async updateSubject(@Param('id') id: string, @Body() body: SubjectInput, @CurrentUser() user: any) {
    this.permissions.assert(user, 'subjects.manage');
    return this.classesService.updateSubject(id, body);
  }

  @Delete('subjects/:id')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Supprimer une matière (avec ses notes seulement si withGrades=true)' })
  async deleteSubject(@Param('id') id: string, @Query('withGrades') withGrades: string | undefined, @CurrentUser() user: any) {
    this.permissions.assert(user, 'subjects.manage');
    return this.classesService.deleteSubject(id, withGrades === 'true', user);
  }

  @Get('teachers')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async getTeachers() {
    return this.classesService.getTeachers();
  }

  @Put('fees')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Modifier les tarifs des classes de l’année courante' })
  async updateFees(@Body() body: { classes: Array<{ id: string; registrationFee: number; reenrollmentFee: number; monthlyTuition: number }> }) {
    return this.classesService.updateFees(body.classes);
  }

  @Get(':id/groups')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Groupes d’une classe partagée entre plusieurs enseignants (filles / garçons…)' })
  classGroups(@Param('id') id: string) {
    return this.groups.overview(id);
  }

  @Put(':id/groups')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Enregistrer les groupes d’une classe et leur enseignant' })
  saveClassGroups(@Param('id') id: string, @Body() body: { groups?: GroupInput[] }, @CurrentUser() user: any) {
    return this.groups.save(id, body, user);
  }

  @Post(':id/groups/split-by-gender')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Répartir les élèves de la classe en un groupe de filles et un groupe de garçons' })
  splitClassByGender(@Param('id') id: string, @CurrentUser() user: any) {
    return this.groups.splitByGender(id, user);
  }

  @Put(':id/groups/assign')
  @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Placer des élèves de la classe dans un groupe' })
  assignClassGroup(@Param('id') id: string, @Body() body: { enrollmentIds?: string[]; groupId?: string | null }, @CurrentUser() user: any) {
    return this.groups.assign(id, body, user);
  }

  @Get(':id')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'OUSTAZ')
  @ApiOperation({ summary: 'Détails d\'une classe avec élèves inscrits' })
  async findOne(@Param('id') id: string, @CurrentUser() user: any) {
    return this.classesService.findOne(id, user);
  }

  @Post()
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Créer une nouvelle classe' })
  async create(@Body() body: any, @CurrentUser() user: any) {
    this.permissions.assert(user, 'classes.manage');
    if (body?.teacherId) this.permissions.assert(user, 'classes.teachers');
    if (this.permissions.can(user, 'classes.amounts')) return this.classesService.create(body);
    // Without the amounts right, the new class takes the amounts of a class of the same level.
    const rest = { ...(body || {}) };
    for (const field of AMOUNT_FIELDS) delete rest[field];
    return this.classesService.create(rest, { inheritAmounts: true });
  }

  @Put(':id')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Modifier une classe' })
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() user: any) {
    if (has(body, CLASS_FIELDS)) this.permissions.assert(user, 'classes.manage');
    if (has(body, AMOUNT_FIELDS)) this.permissions.assert(user, 'classes.amounts');
    if (has(body, ['teacherId', 'coTeacherIds'])) this.permissions.assert(user, 'classes.teachers');
    return this.classesService.update(id, body);
  }
}
