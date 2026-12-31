import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { actorStamp } from '../audit/actor';
import { DEFAULT_SCHOOL_SETTINGS, saveSchoolSettings, schoolSettings } from './school-settings';

@ApiTags('Réglages de l’école')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'DIRECTEUR')
@Controller('school-settings')
export class SchoolSettingsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() @ApiOperation({ summary: 'Rang affiché sur les bulletins, ordre des matières d’arabe, qui cotise à l’APE' })
  async get() { return { ...(await schoolSettings(this.prisma)), defaults: DEFAULT_SCHOOL_SETTINGS }; }

  @Put() @ApiOperation({ summary: 'Modifier les réglages de l’école (audité)' })
  async save(@Body() body: any, @CurrentUser() actor: any) {
    const author = actorStamp(actor);
    const changes = await saveSchoolSettings(this.prisma, body || {}, author.name);
    await this.prisma.businessAudit.create({ data: { action: 'SCHOOL_SETTINGS_SAVED', entityId: 'school-settings', actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(changes) } });
    return this.get();
  }
}
