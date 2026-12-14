import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CertificatesService, type CertificateInput } from './certificates.service';

@ApiTags('Certificats de scolarité')
@Controller('certificates')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class CertificatesController {
  constructor(private readonly service: CertificatesService) {}

  @Get() @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Registre des certificats de scolarité' })
  list(@Query() query: { search?: string; before?: string; studentId?: string }, @CurrentUser() actor: any) { return this.service.list(query, actor); }

  @Get('students') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Rechercher un élève (nom ou matricule) et ses années d’inscription' })
  students(@Query('search') search: string, @CurrentUser() actor: any) { return this.service.searchStudents(search, actor); }

  @Post('preview') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Aperçu du certificat, rien n’est enregistré' })
  preview(@Body() body: CertificateInput, @CurrentUser() actor: any) { return this.service.preview(body, actor); }

  @Post() @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Établir un certificat de scolarité (numéroté)' })
  create(@Body() body: CertificateInput, @CurrentUser() actor: any) { return this.service.create(body, actor); }

  @Get(':id/document') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Certificat à réimprimer : texte, QR code, cachet et signature' })
  document(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: any) { return this.service.document(id, actor); }

  @Post(':id/cancel') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Annuler un certificat' })
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body('reason') reason: string, @CurrentUser() actor: any) { return this.service.cancel(id, reason, actor); }
}

/** Opened by scanning the QR code of a certificate: no account needed. */
@ApiTags('Certificats de scolarité')
@Controller('certificates')
export class CertificateVerificationController {
  constructor(private readonly service: CertificatesService) {}

  @Public() @Get('verify/:code')
  @ApiOperation({ summary: 'Vérifier l’authenticité d’un certificat de scolarité (QR code)' })
  verify(@Param('code') code: string) { return this.service.verify(code); }
}
