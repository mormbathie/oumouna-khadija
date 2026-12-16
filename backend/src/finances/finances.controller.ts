import { RequireFeature } from '../features/feature.decorator';
import { RegistrationReportService } from './registration-report.service';
import type { RegistrationReportQuery } from './registration-report.service';
import { Controller, Get, Post, Body, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { FinancesService } from './finances.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { InvoiceType, PaymentMethod } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Finances & Facturation')
@Controller('finances')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class FinancesController {
  constructor(private readonly financesService: FinancesService, private readonly reportService: RegistrationReportService) {}

  @Get('registration-report')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  registrationReport(@Query() query: RegistrationReportQuery) { return this.reportService.report(query); }

  @Get('registration-report/export')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async exportRegistrationReport(@Query() query: RegistrationReportQuery & { format?: string }, @Res() response: Response) {
    const format = query.format === 'csv' ? 'csv' : 'xlsx';
    const file = await this.reportService.export(query, format);
    response.setHeader('Content-Type', file.mime);
    response.setHeader('Content-Disposition', `attachment; filename="synthese-inscriptions.${file.extension}"`);
    response.send(file.content);
  }

  @Get('stats')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Statistiques financières globales (recouvrement, total encaissé)' })
  @ApiQuery({ name: 'academicYearId', required: false })
  async getStats(@Query('academicYearId') academicYearId?: string) {
    return this.financesService.getFinancialStats(academicYearId);
  }

  @Get('payments')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Historique des paiements, du plus récent au plus ancien, page par page' })
  @ApiQuery({ name: 'skip', required: false })
  @ApiQuery({ name: 'take', required: false })
  paymentHistory(@Query('skip') skip?: string, @Query('take') take?: string) {
    return this.financesService.paymentHistory(Number(skip) || 0, Number(take) || 30);
  }

  @Get('invoices')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Liste des factures avec filtres' })
  @ApiQuery({ name: 'studentId', required: false })
  @ApiQuery({ name: 'classroomId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'academicYearId', required: false })
  async getInvoices(
    @Query('studentId') studentId?: string,
    @Query('classroomId') classroomId?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('academicYearId') academicYearId?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('group') group?: string,
    @Query('billingMonth') billingMonth?: string,
  ) {
    return this.financesService.getInvoices({
      studentId,
      classroomId,
      status,
      type,
      academicYearId,
      category,
      search,
      group,
      billingMonth,
    });
  }

  @Get('invoices-legacy/tuition')
  @Roles('ADMIN')
  analyzeLegacyTuition(@Query('academicYearId') academicYearId?: string) { return this.financesService.analyzeLegacyTuition(academicYearId); }

  @Post('invoices-legacy/tuition/confirm')
  @Roles('ADMIN')
  confirmLegacyTuition(@Body() body: { updates: { invoiceId:string; billingMonth:string }[]; reason:string }, @CurrentUser() actor:any) { return this.financesService.confirmLegacyTuition(body, actor); }

  @Get('invoices/:id')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Détails d\'une facture avec historique des paiements et reçu' })
  async getInvoice(@Param('id') id: string) {
    return this.financesService.getInvoice(id);
  }

  @Post('invoices/:id/email')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  emailInvoice(@Param('id') id: string) { return this.financesService.emailInvoice(id); }

  @Post('payments/:id/email-receipt')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  emailReceipt(@Param('id') id: string) { return this.financesService.emailReceipt(id); }

  @Post('invoices')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Créer une facture pour un élève' })
  async createInvoice(
    @Body()
    body: {
      studentId: string;
      academicYearId?: string;
      title: string;
      type: InvoiceType;
      amount: number;
      dueDate: string;
    },
    @CurrentUser() actor: any,
  ) {
    return this.financesService.createInvoice(body, actor);
  }

  @Post('invoices/generate-batch')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Générer automatiquement les mensualités pour toute une classe' })
  async generateBatch(
    @Body()
    body: {
      classroomId: string;
      billingMonth: string;
      dueDate: string;
      academicYearId?: string;
      preview?: boolean;
    },
    @CurrentUser() actor: any,
  ) {
    return this.financesService.generateTuitionInvoicesForClass(body, actor);
  }

  @RequireFeature('activities')
  @Post('activities/invoices')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async activityInvoice(@Body() body: { studentId: string; category: string; month?: string }, @CurrentUser() actor: any) {
    return this.financesService.createActivityInvoice(body, actor);
  }

  @Post('payments/settle-batch')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  async settleBatch(@Body() body: { invoices: { id: string; balance: number }[]; paymentMethod: PaymentMethod; reference?: string; notes?: string }, @CurrentUser() actor: any) {
    return this.financesService.settleBatch(body, actor);
  }

  @Post('payments')
  @Roles('ADMIN', 'DIRECTEUR', 'COMPTABLE')
  @ApiOperation({ summary: 'Enregistrer un paiement / versement pour une facture (génère un reçu)' })
  async recordPayment(
    @Body()
    body: {
      invoiceId: string;
      amount: number;
      paymentMethod: PaymentMethod;
      reference?: string;
      notes?: string;
      paymentDate?: string;
      clientRequestId?: string;
    },
    @CurrentUser() actor: any,
  ) {
    return this.financesService.recordPayment(body, actor);
  }
}
