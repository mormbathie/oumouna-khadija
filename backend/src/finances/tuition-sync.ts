import { InvoiceStatus, InvoiceType, Prisma } from '@prisma/client';
import { FeeClass, FeeOptions, schoolFees } from '../school/school-options';

export const currentBillingMonth = (now = new Date()) => now.toISOString().slice(0, 7);

/**
 * Brings the pupil's open monthly invoices (current month and later) in line with the pupil's
 * current options (sex, regime, class, monthly options). An approved discount keeps its amount: the
 * gross amount follows the pupil's file and the net is gross − discount. A discount larger than the new
 * gross, or a month already paid beyond the new amount, is left as billed (an accounting decision).
 */
export async function syncOpenTuition(tx: Prisma.TransactionClient, params: {
  studentId: string; academicYearId: string; profile: FeeOptions; classroom: FeeClass; fromMonth?: string;
  actor: { id: string; name: string; role: string }; reason: string;
  /** Name of the new class, after a change of class: the open monthly invoices take it in their title. */
  classroomName?: string;
}) {
  const fromMonth = params.fromMonth || currentBillingMonth();
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE "studentId" = ${params.studentId} AND "academicYearId" = ${params.academicYearId} AND type = 'TUITION' AND "cancelledAt" IS NULL FOR UPDATE`);
  const invoices = await tx.invoice.findMany({ where: { studentId: params.studentId, academicYearId: params.academicYearId, type: InvoiceType.TUITION, cancelledAt: null, billingMonth: { gte: fromMonth } } });
  const grossAmount = schoolFees(params.profile, params.classroom).monthlyTuition;
  const changes: { invoiceNumber: string; billingMonth: string | null; previousAmount: number; amount: number }[] = [];
  const kept: string[] = [];
  for (const invoice of invoices) {
    const discount = Number(invoice.discountAmount || 0);
    if (discount > grossAmount) { kept.push(invoice.invoiceNumber); continue; }
    const amount = grossAmount - discount;
    const title = params.classroomName && invoice.billingMonth && invoice.balance > 0
      ? `Scolarité ${new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${invoice.billingMonth}-01T00:00:00Z`))} - ${params.classroomName}` : invoice.title;
    if (amount === invoice.amount) {
      if (title !== invoice.title) await tx.invoice.update({ where: { id: invoice.id }, data: { title } });
      continue;
    }
    if (amount < invoice.paidAmount) { kept.push(invoice.invoiceNumber); continue; }
    const balance = amount - invoice.paidAmount;
    await tx.invoice.update({ where: { id: invoice.id }, data: {
      amount, balance, title, ...(discount > 0 || invoice.grossAmount != null ? { grossAmount } : {}),
      status: balance <= 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID,
    } });
    await tx.businessAudit.create({ data: {
      action: 'TUITION_OPTIONS_ADJUSTED', entityId: invoice.id, actorId: params.actor.id, actorName: params.actor.name, actorRole: params.actor.role,
      reason: params.reason,
      details: JSON.stringify({ studentId: params.studentId, invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth, previousAmount: invoice.amount, grossAmount, discountAmount: discount, amount, paidAmount: invoice.paidAmount, balance }),
    } });
    changes.push({ invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth, previousAmount: invoice.amount, amount });
  }
  return { changes, kept };
}
