import { Body, Controller, Delete, Get, Patch, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PlaneteService } from './planete.service';

const send = (response: Response, file: { filename: string; mime?: string; data: Buffer }) => {
  response.setHeader('Content-Type', file.mime || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Disposition', `attachment; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  response.send(file.data);
};

@ApiTags('Export vers PLANETE 3')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'DIRECTEUR')
@Controller('planete')
export class PlaneteController {
  constructor(private readonly service: PlaneteService) {}

  @Get('preview')
  preview() { return this.service.preview(); }

  @Patch('school')
  saveSchool(@Body() body: { code?: string; name?: string }) { return this.service.saveSchool(body); }

  @Post('template')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  saveTemplate(@UploadedFile() file: any, @CurrentUser() actor: any) { return this.service.saveTemplate(file, actor); }

  @Delete('template')
  removeTemplate() { return this.service.removeTemplate(); }

  @Get('template')
  async template(@Res() response: Response) { send(response, await this.service.templateFile()); }

  @Post('export')
  async export(@Body() body: { classIds?: string[] }, @CurrentUser() actor: any, @Res() response: Response) {
    const ids = Array.isArray(body?.classIds) ? body.classIds.filter((id): id is string => typeof id === 'string') : undefined;
    send(response, await this.service.export(ids, actor));
  }
}
