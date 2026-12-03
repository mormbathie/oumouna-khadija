import { BadRequestException } from '@nestjs/common';
import { InvoiceStatus, InvoiceType, Prisma } from '@prisma/client';
import { FeeClass, FeeOptions, registrationAdjustment } from '../school/school-options';

/**
 * Brings the pupil's registration invoice in line with a change of options, class or regime.
 * strict: refuse a change that would bring the amount due below what was already paid (pupil form);
 * otherwise such an invoice is left as billed (a refund is an accounting decision) and reported in `kept`.
 */
export async function syncRegistrationInvoice(tx: Prisma.TransactionClient, params: {
  studentId: string; academicYearId: string; current: FeeOptions; next: FeeOptions; previousClass: FeeClass; classroom: FeeClass; strict: boolean;
}) {
  // Lock invoices before reading their paid amounts: simultaneous cash receipts remain safe.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE "studentId" = ${params.studentId} AND "academicYearId" = ${params.academicYearId} AND type = 'REGISTRATION' FOR UPDATE`);
  const invoices = await tx.invoice.findMany({ where: { studentId: params.studentId, academicYearId: params.academicYearId, type: InvoiceType.REGISTRATION, cancelledAt: null } });
  if (invoices.length > 1) {
    if (params.strict) throw new BadRequestException('Plusieurs factures d’inscription existent : faites vérifier le dossier avant de changer les options.');
    return { changed: null, kept: invoices.map(invoice => invoice.invoiceNumber) };
  }
  const invoice = invoices[0];
  if (!invoice) return { changed: null, kept: [] as string[] };
  const adjustment = registrationAdjustment(params.current, params.next, params.previousClass, params.classroom, invoice);
  const discountAmount = Number(invoice.discountAmount || 0);
  const grossAmount = adjustment.registrationFee;
  const amount = grossAmount - discountAmount;
  if (amount < invoice.paidAmount || amount < 0) {
    if (params.strict) throw new BadRequestException('La modification ferait passer le montant dû sous les paiements encaissés. Une régularisation comptable est nécessaire.');
    return { changed: null, kept: [invoice.invoiceNumber] };
  }
  const balance = amount - invoice.paidAmount;
  await tx.invoice.update({ where: { id: invoice.id }, data: { grossAmount, amount, balance, registrationOptions: adjustment.registrationOptions,
    status: balance === 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID } });
  return { changed: { invoiceNumber: invoice.invoiceNumber, previousAmount: invoice.amount, amount }, kept: [] as string[] };
}
