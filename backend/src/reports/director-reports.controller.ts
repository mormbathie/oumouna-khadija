import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Readable } from 'node:stream';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DirectorReportsService } from './director-reports.service';

@ApiTags('Rapports de la direction')
@Controller('director-reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class DirectorReportsController {
  constructor(private readonly service: DirectorReportsService) {}

  @Get() @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Rapports journaliers et mensuels déjà établis' })
  list(@Query() query: { kind?: string; before?: string }, @CurrentUser() actor: any) { return this.service.list(actor, query); }

  @Get('settings') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Réglages d’envoi des rapports' })
  settings() { return this.service.settingsView(); }

  @Put('settings') @Roles('ADMIN')
  @ApiOperation({ summary: 'Modifier les réglages d’envoi des rapports' })
  saveSettings(@Body() body: any, @CurrentUser() actor: any) { return this.service.saveSettings(body, actor); }

  @Post('send') @Roles('ADMIN', 'DIRECTEUR')
  @ApiOperation({ summary: 'Établir et envoyer un rapport maintenant (test ou rattrapage)' })
  send(@Body() body: { kind?: string; period?: string }, @CurrentUser() actor: any) { return this.service.sendNow(body, actor); }

  @Get(':id') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Contenu d’un rapport' })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: any) { return this.service.get(id, actor); }

  @Get(':id/pdf') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Télécharger un rapport en PDF' })
  async pdf(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: any) {
    const { buffer, filename } = await this.service.pdf(id, actor);
    return new StreamableFile(Readable.from([buffer]), { type: 'application/pdf', disposition: `attachment; filename="${filename}"` });
  }
}
