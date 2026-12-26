import { Body, Controller, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MonthlyReportService } from './monthly-report.service';
import { SalariesService } from './salaries.service';

const READERS = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];
const DIRECTION = ['ADMIN', 'DIRECTEUR'];

@ApiTags('Bilan du mois et salaires')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class MonthlyReportController {
  constructor(private readonly reports: MonthlyReportService, private readonly salaries: SalariesService) {}

  @Get('monthly-report') @Roles(...READERS)
  report(@Query('month') month: string, @Query('academicYearId') academicYearId?: string) { return this.reports.report(month, academicYearId); }

  @Get('monthly-report/export') @Roles(...READERS)
  async export(@Query('month') month: string, @Query('academicYearId') academicYearId: string | undefined, @Res() response: Response) {
    const file = await this.reports.workbook(month, academicYearId);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.send(file.data);
  }

  @Post('monthly-report/:month/close') @Roles(...DIRECTION)
  close(@Param('month') month: string, @Body() body: { note?: string }, @CurrentUser() actor: any) { return this.reports.close(month, body?.note, actor); }

  @Post('monthly-report/:month/reopen') @Roles('ADMIN')
  reopen(@Param('month') month: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.reports.reopen(month, body?.reason, actor); }

  @Get('salaries/funds') @Roles(...READERS)
  funds() { return this.salaries.funds(); }

  @Get('salaries/employees') @Roles(...READERS)
  employees() { return this.salaries.employees(); }

  @Post('salaries/employees') @Roles(...DIRECTION)
  createEmployee(@Body() body: any, @CurrentUser() actor: any) { return this.salaries.createEmployee(body, actor); }

  @Patch('salaries/employees/:id') @Roles(...DIRECTION)
  updateEmployee(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.salaries.updateEmployee(id, body, actor); }

  @Post('salaries/employees/:id/rates') @Roles(...DIRECTION)
  addRate(@Param('id') id: string, @Body() body: any, @CurrentUser() actor: any) { return this.salaries.addRate(id, body, actor); }

  @Get('salaries/payroll') @Roles(...READERS)
  payroll(@Query('month') month: string) { return this.salaries.payroll(month); }

  @Post('salaries/payments') @Roles(...READERS)
  pay(@Body() body: any, @CurrentUser() actor: any) { return this.salaries.pay(body, actor); }

  @Post('salaries/payments/:id/cancel') @Roles(...DIRECTION)
  cancel(@Param('id') id: string, @Body() body: { reason?: string }, @CurrentUser() actor: any) { return this.salaries.cancelPayment(id, body?.reason, actor); }
}
