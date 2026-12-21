import { BadRequestException } from '@nestjs/common';
import { InvoiceStatus, InvoiceType, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { schoolFees } from '../school/school-options';
import { YearDiscount, discountedTuition } from './tuition-discount';
import { currentBillingMonth } from './tuition-sync';

// The rules of the monthly billing, in one place: the automatic generation, the per-class button,
// the "missing months" of one pupil and the late-registration correction all decide the same way
// whether a month is billed and for how much.

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const monthKey = (date: Date) => date.toISOString().slice(0, 7);
export const monthLabel = (billingMonth: string) => { const [y, m] = billingMonth.split('-').map(Number); return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1))); };
export const monthEnd = (billingMonth: string) => { const [y, m] = billingMonth.split('-').map(Number); return new Date(Date.UTC(y, m, 0, 23, 59, 59, 999)); };
export function monthsBetween(first: string, last: string) {
  const months: string[] = [];
  let [year, month] = first.split('-').map(Number);
  for (let guard = 0; guard < 36; guard++) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > last) break;
    months.push(key);
    month++; if (month > 12) { month = 1; year++; }
  }
  return months;
}

/** Why a month is not billed (the codes of the monthly generation). */
export type SkipReason = 'NOT_ENROLLED_YET' | 'LEFT_BEFORE_OR_DURING_MONTH' | 'ALREADY_EXISTS' | 'LEGACY_MONTH_UNKNOWN' | 'NO_MONTHLY_FEE' | 'FULL_YEAR_DISCOUNT';
export const SKIP_LABELS: Record<SkipReason, string> = {
  NOT_ENROLLED_YET: 'Avant l’entrée à l’école', LEFT_BEFORE_OR_DURING_MONTH: 'Après le départ', ALREADY_EXISTS: 'Déjà facturé',
  LEGACY_MONTH_UNKNOWN: 'À vérifier : ancienne mensualité sans mois', NO_MONTHLY_FEE: 'Pas de mensualité prévue', FULL_YEAR_DISCOUNT: 'Exonéré (réduction totale)',
};

/** One pupil, one month: billed or not, and the amount (yearly discount applied). */
export function tuitionRule(input: {
  billingMonth: string; enrollmentDate: Date; departedOn?: Date | null; existingInvoiceNumber?: string | null; legacyUnknown?: boolean;
  student: any; classroom: any; yearDiscount?: YearDiscount | null;
}): { reason: SkipReason; invoiceNumber?: string } | { reason: null; amount: number; grossAmount: number; fields: Record<string, unknown> } {
  const end = monthEnd(input.billingMonth);
  if (input.enrollmentDate > end) return { reason: 'NOT_ENROLLED_YET' };
  if (input.departedOn && input.departedOn <= end) return { reason: 'LEFT_BEFORE_OR_DURING_MONTH' };
  if (input.existingInvoiceNumber) return { reason: 'ALREADY_EXISTS', invoiceNumber: input.existingInvoiceNumber };
  if (input.legacyUnknown) return { reason: 'LEGACY_MONTH_UNKNOWN' };
  const grossAmount = schoolFees(input.student, input.classroom).monthlyTuition;
  if (grossAmount <= 0) return { reason: 'NO_MONTHLY_FEE' };
  const priced = discountedTuition(grossAmount, input.yearDiscount);
  if (priced.exempt) return { reason: 'FULL_YEAR_DISCOUNT' };
  return { reason: null, amount: priced.amount, grossAmount, fields: priced.fields };
}

/** The monthly invoice exactly as the monthly generation writes it. */
export function tuitionInvoiceData(params: { studentId: string; academicYearId: string; classroomName: string; billingMonth: string; amount: number; fields: Record<string, unknown>;
  dueDate: Date; author: { id: string; name: string; role: string } }): Prisma.InvoiceUncheckedCreateInput {
  return {
    invoiceNumber: `FAC-${new Date().getFullYear()}-${randomUUID().toUpperCase()}`, studentId: params.studentId, academicYearId: params.academicYearId,
    title: `Scolarité ${monthLabel(params.billingMonth)} - ${params.classroomName}`, type: InvoiceType.TUITION, billingMonth: params.billingMonth,
    tuitionPeriodKey: `TUITION:${params.studentId}:${params.academicYearId}:${params.billingMonth}`, amount: params.amount, paidAmount: 0, balance: params.amount, ...params.fields,
    dueDate: params.dueDate, status: InvoiceStatus.UNPAID, createdById: params.author.id, createdByName: params.author.name, createdByRole: params.author.role,
  } as Prisma.InvoiceUncheckedCreateInput;
}

const DUE_DAY_KEY = 'tuitionAuto.dueDay';
/** Due date of a month (the day chosen for the monthly generation, the 1st by default). */
export async function dueDateFor(tx: Prisma.TransactionClient, billingMonth: string) {
  const value = Number((await tx.appSetting.findUnique({ where: { key: DUE_DAY_KEY } }))?.value);
  const day = Number.isInteger(value) && value >= 1 && value <= 28 ? value : 1;
  return new Date(`${billingMonth}-${String(day).padStart(2, '0')}T00:00:00.000Z`);
}

export type MonthRow = { billingMonth: string; label: string; status: 'MISSING' | 'SKIPPED'; reason: SkipReason | null; reasonLabel: string | null; amount: number; grossAmount?: number; discountAmount?: number; invoiceNumber?: string };

/**
 * The months of the pupil's current school year, from its first month to the current month (never a
 * month to come): billed, missing (with the amount the monthly generation would bill) or skipped.
 */
export async function tuitionMonths(tx: Prisma.TransactionClient, studentId: string, now = new Date()) {
  const student = await tx.student.findUnique({ where: { id: studentId }, include: {
    departure: true,
    enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, include: { classroom: true, academicYear: true } },
  } });
  if (!student) throw new BadRequestException('Élève introuvable.');
  const enrollment = student.enrollments[0];
  if (!enrollment) throw new BadRequestException('L’élève n’est pas inscrit pour l’année en cours.');
  const year = enrollment.academicYear;
  const first = monthKey(year.startDate), last = [monthKey(year.endDate), currentBillingMonth(now)].sort()[0];
  const [invoices, yearDiscount] = await Promise.all([
    tx.invoice.findMany({ where: { studentId, academicYearId: year.id, type: InvoiceType.TUITION, cancelledAt: null }, select: { invoiceNumber: true, billingMonth: true } }),
    tx.tuitionDiscount.findFirst({ where: { studentId, academicYearId: year.id } }),
  ]);
  const legacyUnknown = invoices.some(row => !row.billingMonth);
  const months: MonthRow[] = monthsBetween(first, last).map(billingMonth => {
    const rule = tuitionRule({ billingMonth, enrollmentDate: enrollment.enrollmentDate, departedOn: student.departure?.departedOn,
      existingInvoiceNumber: invoices.find(row => row.billingMonth === billingMonth)?.invoiceNumber, legacyUnknown, student, classroom: enrollment.classroom, yearDiscount });
    if (rule.reason) return { billingMonth, label: monthLabel(billingMonth), status: 'SKIPPED', reason: rule.reason, reasonLabel: SKIP_LABELS[rule.reason], amount: 0, ...('invoiceNumber' in rule && rule.invoiceNumber ? { invoiceNumber: rule.invoiceNumber } : {}) };
    return { billingMonth, label: monthLabel(billingMonth), status: 'MISSING', reason: null, reasonLabel: null, amount: rule.amount,
      ...(rule.fields.discountAmount ? { grossAmount: rule.grossAmount, discountAmount: Number(rule.fields.discountAmount) } : {}) };
  });
  return { student, enrollment, year, months, yearDiscount, firstMonth: first, lastMonth: last };
}

/**
 * Creates the chosen missing months (all of them when `only` is not given). A month that is not
 * missing any more (billed meanwhile, skipped, or to come) is refused with its reason.
 */
export async function createMissingTuition(tx: Prisma.TransactionClient, params: { studentId: string; only?: string[]; author: { id: string; name: string; role: string }; now?: Date }) {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`TUITION-STUDENT:${params.studentId}`}))`);
  const plan = await tuitionMonths(tx, params.studentId, params.now);
  const wanted = params.only ? [...new Set(params.only)] : plan.months.filter(row => row.status === 'MISSING').map(row => row.billingMonth);
  for (const month of wanted) {
    if (!MONTH.test(month)) throw new BadRequestException(`Mois invalide : ${month}.`);
    const row = plan.months.find(item => item.billingMonth === month);
    if (!row) throw new BadRequestException(month > plan.lastMonth ? `${monthLabel(month)} est un mois à venir : il sera facturé par la génération mensuelle.` : `${monthLabel(month)} est en dehors de l’année scolaire.`);
    if (row.status !== 'MISSING') throw new BadRequestException(`${row.label} : ${row.reasonLabel}.`);
  }
  const created: { billingMonth: string; label: string; amount: number; invoiceNumber: string }[] = [];
  for (const month of wanted.sort()) {
    const row = plan.months.find(item => item.billingMonth === month)!;
    const rule = tuitionRule({ billingMonth: month, enrollmentDate: plan.enrollment.enrollmentDate, departedOn: plan.student.departure?.departedOn, student: plan.student, classroom: plan.enrollment.classroom, yearDiscount: plan.yearDiscount });
    if (rule.reason) throw new BadRequestException(`${row.label} : ${SKIP_LABELS[rule.reason]}.`);
    const invoice = await tx.invoice.create({ data: tuitionInvoiceData({ studentId: params.studentId, academicYearId: plan.year.id, classroomName: plan.enrollment.classroom.name,
      billingMonth: month, amount: rule.amount, fields: rule.fields, dueDate: await dueDateFor(tx, month), author: params.author }) });
    created.push({ billingMonth: month, label: row.label, amount: invoice.amount, invoiceNumber: invoice.invoiceNumber });
  }
  return { plan, created, total: created.reduce((sum, row) => sum + row.amount, 0) };
}
