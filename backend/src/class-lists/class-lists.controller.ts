import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireFeature } from '../features/feature.decorator';
import { ClassListsService } from './class-lists.service';

@ApiTags('Listes nominatives')
@RequireFeature('classLists')
@Controller('class-lists')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class ClassListsController {
  constructor(private readonly service: ClassListsService) {}

  @Get('columns') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT')
  columns(@CurrentUser() user: any) { return this.service.columns(user); }

  @Get() @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT')
  @ApiOperation({ summary: 'Listes nominatives par classe (année en cours)' })
  lists(@Query() query: any, @CurrentUser() user: any) { return this.service.lists(query, user); }

  @Get('export') @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT')
  @ApiOperation({ summary: 'Listes nominatives au format Excel (une feuille par classe)' })
  async export(@Query() query: any, @CurrentUser() user: any, @Res() response: Response) {
    const file = await this.service.workbook(query, user);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="listes-nominatives.xlsx"');
    response.send(file);
  }
}
