import { Body, Controller, Get, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ExternalImportService } from './external-import.service';

@ApiTags('Import de données d’ailleurs')
@Controller('external-import')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@ApiBearerAuth()
export class ExternalImportController {
  constructor(private readonly service: ExternalImportService) {}

  @Get('kinds') @ApiOperation({ summary: 'Ce qui peut être importé et les colonnes comprises' })
  kinds() { return this.service.kinds(); }

  @Post('read') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Lire un fichier Excel ou CSV (titres, lignes, correspondances proposées)' })
  read(@UploadedFile() file: any) { return this.service.read(file); }

  @Post(':kind/check') @ApiOperation({ summary: 'Vérifier chaque ligne sans rien enregistrer' })
  check(@Param('kind') kind: string, @Body() body: any) { return this.service.check(kind, body); }

  @Post(':kind/run') @ApiOperation({ summary: 'Importer les lignes valides' })
  run(@Param('kind') kind: string, @Body() body: any, @CurrentUser() user: any) { return this.service.run(kind, body, user); }
}
