import { BadRequestException, Body, Controller, Get, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { diskStorage } from 'multer';
import { tmpdir } from 'node:os';
import { rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { BackupsService } from './backups.service';

const upload = FileInterceptor('file', {
  storage: diskStorage({ destination: tmpdir(), filename: (_request, _file, done) => done(null, `restore-upload-${randomBytes(8).toString('hex')}`) }),
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
});

@ApiTags('Sauvegardes')
@Controller('backups')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class BackupsController {
  constructor(private readonly service: BackupsService) {}

  @Get() @ApiOperation({ summary: 'Sauvegardes disponibles, restauration en attente, données d’avant' })
  list() { return this.service.list(); }

  @Get('download') @ApiOperation({ summary: 'Télécharger une sauvegarde (.sql.gz)' })
  async download(@Query('id') id: string, @Res() response: any) {
    const { stream, filename } = await this.service.download(id);
    response.setHeader('Content-Type', 'application/gzip');
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    stream.pipe(response);
  }

  @Post('points') @ApiOperation({ summary: 'Faire une copie des données maintenant' })
  createPoint() { return this.service.createPoint('manuelle'); }

  @Post('prepare') @ApiOperation({ summary: 'Étape 1 : vérifier une sauvegarde du serveur ou une copie, sans rien changer' })
  prepare(@Body() body: { id?: string }) { return this.service.prepare({ id: body?.id }); }

  @Post('prepare-upload') @UseInterceptors(upload) @ApiOperation({ summary: 'Étape 1 : vérifier un fichier de sauvegarde envoyé' })
  async prepareUpload(@UploadedFile() file: any) {
    if (!file?.path) throw new BadRequestException('Choisissez un fichier de sauvegarde (.sql.gz ou .sql).');
    try { return await this.service.prepare({ file: file.path, fileName: file.originalname }); }
    finally { await rm(file.path, { force: true }); }
  }

  @Post('cancel') @ApiOperation({ summary: 'Abandonner la vérification en cours' })
  cancel() { return this.service.cancel(); }

  @Post('restore') @ApiOperation({ summary: 'Étape 2 : remplacer les données par la sauvegarde vérifiée' })
  restore(@CurrentUser() user: any, @Body() body: { id?: string; confirmation?: string; password?: string; totp?: string }) { return this.service.restore(user, body); }

  @Post('undo') @ApiOperation({ summary: 'Revenir aux données d’avant la dernière restauration' })
  undo(@CurrentUser() user: any, @Body() body: { confirmation?: string; password?: string; totp?: string }) { return this.service.undo(user, body); }
}
