import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { discountedTuition } from './tuition-discount';
import { InvoiceStatus, InvoiceType, PaymentMethod, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { schoolFees } from '../school/school-options';
import { FinancesService } from './finances.service';
import { currentBillingMonth } from './tuition-sync';

const MONTH_LABEL = (month: string) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${month}-01T00:00:00Z`));
const monthsBetween = (first: string, last: string) => {
  const months: string[] = [];
  let [year, month] = first.split('-').map(Number);
  for (let guard = 0; guard < 24; guard++) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > last) break;
    months.push(key);
    month++; if (month > 12) { month = 1; year++; }
  }
  return months;
};
const invoiceSelect = { id: true, invoiceNumber: true, title: true, type: true, billingMonth: true, amount: true, paidAmount: true, balance: true, dueDate: true, status: true } as const;

/**
 * Family billing: one statement and one payment for all the children of a parent, and the
 * payment of a whole school year at once (the remaining monthly invoices are created first).
 */
@Injectable()
export class FamilyBillingService {
  constructor(private readonly prisma: PrismaService, private readonly finances: FinancesService) {}

  private childrenWhere(parentId: string): Prisma.StudentWhereInput {
    return { OR: [{ parentId }, { guardians: { some: { parentId } } }] };
  }

  private method(value: unknown) {
    if (!Object.values(PaymentMethod).includes(value as PaymentMethod)) throw new BadRequestException('Mode de paiement invalide.');
    return value as PaymentMethod;
  }

  private text(value: unknown, label: string) {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || value.length > 1000) throw new BadRequestException(`${label} invalide (1 000 caractères maximum).`);
    return value.trim() || undefined;
  }

  /** The parent, each child with their open invoices, and what paying the whole year would add. */
  async family(parentId: string) {
    const parent = await this.prisma.parent.findUnique({ where: { id: parentId }, select: { id: true, firstName: true, lastName: true, phone: true, email: true } });
    if (!parent) throw new NotFoundException('Parent introuvable.');
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    const children = await this.prisma.student.findMany({
      where: { ...this.childrenWhere(parentId), departure: { is: null } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, matricule: true,
        enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, select: { classroom: { select: { name: true } } } },
        invoices: { where: { cancelledAt: null, balance: { gt: 0 } }, orderBy: [{ billingMonth: 'asc' }, { createdAt: 'asc' }], select: invoiceSelect } },
    });
    const rows = await Promise.all(children.map(async child => {
      const year_ = year ? await this.yearPlan(child.id, false).catch(() => null) : null;
      return { id: child.id, firstName: child.firstName, lastName: child.lastName, matricule: child.matricule,
        classroom: child.enrollments[0]?.classroom?.name || null, invoices: child.invoices,
        balance: child.invoices.reduce((sum, invoice) => sum + invoice.balance, 0),
        year: year_ ? { months: year_.toCreate.map(row => row.billingMonth), toCreate: year_.toCreate, total: year_.total } : null };
    }));
    return { parent, academicYear: year ? { id: year.id, name: year.name } : null, children: rows, balance: rows.reduce((sum, row) => sum + row.balance, 0) };
  }

  /** Remaining months of the current year without a monthly invoice, and every open invoice of the year. */
  private async yearPlan(studentId: string, strict: boolean, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const student = await tx.student.findUnique({ where: { id: studentId }, include: {
      departure: true,
      enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, include: { classroom: true, academicYear: true } },
    } });
    if (!student) throw new NotFoundException('Élève introuvable.');
    const enrollment = student.enrollments[0];
    if (!enrollment) throw new BadRequestException('L’élève n’est pas inscrit pour l’année en cours.');
    if (student.departure) throw new BadRequestException('Cet élève a quitté l’établissement.');
    const year = enrollment.academicYear;
    const first = [currentBillingMonth(), year.startDate.toISOString().slice(0, 7), enrollment.enrollmentDate.toISOString().slice(0, 7)].sort().at(-1)!;
    const last = year.endDate.toISOString().slice(0, 7);
    const grossAmount = schoolFees({ ...student, registrationKind: enrollment.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW' }, enrollment.classroom).monthlyTuition;
    const priced = discountedTuition(grossAmount, await tx.tuitionDiscount.findFirst({ where: { studentId, academicYearId: year.id } }));
    const amount = priced.exempt ? 0 : priced.amount;
    if (strict && grossAmount <= 0) throw new BadRequestException('Aucune mensualité n’est prévue pour cet élève.');
    const existing = await tx.invoice.findMany({ where: { studentId, academicYearId: year.id, type: InvoiceType.TUITION, cancelledAt: null }, select: { billingMonth: true } });
    if (strict && existing.some(row => row.billingMonth === null)) {
      throw new BadRequestException('Des mensualités anciennes sans mois précis existent : confirmez leur mois dans Finances avant de payer l’année.');
    }
    const billed = new Set(existing.map(row => row.billingMonth));
    const toCreate = amount > 0 ? monthsBetween(first, last).filter(month => !billed.has(month)).map(billingMonth => ({ billingMonth, label: MONTH_LABEL(billingMonth), amount, ...(priced.fields.discountAmount ? { grossAmount, discountAmount: priced.fields.discountAmount } : {}) })) : [];
    const discountFields = priced.fields;
    const open = await tx.invoice.findMany({ where: { studentId, academicYearId: year.id, cancelledAt: null, balance: { gt: 0 } }, orderBy: [{ billingMonth: 'asc' }, { createdAt: 'asc' }], select: invoiceSelect });
    const total = toCreate.reduce((sum, row) => sum + row.amount, 0) + open.reduce((sum, row) => sum + row.balance, 0);
    // The school-fee months still to pay, in order: open monthly invoices and months not billed yet.
    const months = [
      ...open.filter(row => row.type === InvoiceType.TUITION && row.billingMonth).map(row => ({ billingMonth: row.billingMonth!, label: MONTH_LABEL(row.billingMonth!), amount: row.balance, invoiceId: row.id as string | null })),
      ...toCreate.map(row => ({ billingMonth: row.billingMonth, label: row.label, amount: row.amount, invoiceId: null as string | null })),
    ].sort((a, b) => a.billingMonth.localeCompare(b.billingMonth));
    return { student, enrollment, year, toCreate, open, total, discountFields, months };
  }

  /**
   * Whole school year: creates the remaining monthly invoices and pays everything still due this year,
   * in one go. With `months` (a number), only the first N school-fee months still to pay, in order
   * (open monthly invoices first, then the next months, created now): "pay 6 months".
   */
  async payYear(studentId: string, data: { paymentMethod?: string; reference?: string; notes?: string; preview?: boolean; months?: unknown }, actor: ActingUser) {
    const count = data?.months === undefined || data?.months === null || data?.months === '' ? null : Number(data.months);
    if (count !== null && (!Number.isInteger(count) || count < 1 || count > 24)) throw new BadRequestException('Nombre de mois invalide.');
    if (data?.preview) {
      const plan = await this.yearPlan(studentId, true);
      return { preview: true, studentId, toCreate: plan.toCreate, open: plan.open, total: plan.total,
        months: plan.months.map(({ invoiceId, ...row }) => ({ ...row, billed: Boolean(invoiceId) })) };
    }
    if (count !== null) return this.payMonths(studentId, count, data, actor);
    const author = actorStamp(actor);
    const paymentMethod = this.method(data?.paymentMethod);
    const reference = this.text(data?.reference, 'Référence'), notes = this.text(data?.notes, 'Notes');
    const batchId = randomUUID();
    const result = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`YEAR:${studentId}`}))`);
      const plan = await this.yearPlan(studentId, true, tx);
      const monthLabel = (month: string) => MONTH_LABEL(month);
      const dueDate = new Date();
      for (const row of plan.toCreate) {
        await tx.invoice.create({ data: {
          invoiceNumber: `FAC-${new Date().getFullYear()}-${randomUUID().toUpperCase()}`, studentId, academicYearId: plan.year.id,
          title: `Scolarité ${monthLabel(row.billingMonth)} - ${plan.enrollment.classroom.name}`, type: InvoiceType.TUITION, billingMonth: row.billingMonth,
          tuitionPeriodKey: `TUITION:${studentId}:${plan.year.id}:${row.billingMonth}`, amount: row.amount, paidAmount: 0, balance: row.amount, ...plan.discountFields,
          dueDate, status: InvoiceStatus.UNPAID, createdById: author.id, createdByName: author.name, createdByRole: author.role,
        } });
      }
      const open = await tx.invoice.findMany({ where: { studentId, academicYearId: plan.year.id, cancelledAt: null, balance: { gt: 0 } }, select: { id: true, balance: true } });
      if (!open.length) throw new BadRequestException('Toute l’année est déjà réglée.');
      const payments = await this.finances.settleInTransaction(tx, open, { paymentMethod, reference, notes: notes || `Paiement de l’année ${plan.year.name}` }, author, batchId);
      const total = payments.reduce((sum, row) => sum + row.amount, 0);
      await tx.businessAudit.create({ data: { action: 'TUITION_YEAR_PAID', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ batchId, academicYear: plan.year.name, createdMonths: plan.toCreate.map(row => row.billingMonth), payments: payments.length, total, paymentMethod }) } });
      return { batchId, count: payments.length, total, createdMonths: plan.toCreate.length };
    }, { isolationLevel: 'Serializable', timeout: 30000 });
    return { ...result, receipt: await this.batchReceipt(batchId) };
  }

  private async payMonths(studentId: string, count: number, data: { paymentMethod?: string; reference?: string; notes?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const paymentMethod = this.method(data?.paymentMethod);
    const reference = this.text(data?.reference, 'Référence'), notes = this.text(data?.notes, 'Notes');
    const batchId = randomUUID();
    const result = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`YEAR:${studentId}`}))`);
      const plan = await this.yearPlan(studentId, true, tx);
      if (!plan.months.length) throw new BadRequestException('Toutes les mensualités de l’année sont déjà réglées.');
      if (count > plan.months.length) throw new BadRequestException(`Il ne reste que ${plan.months.length} mois à payer cette année.`);
      const chosen = plan.months.slice(0, count);
      const items: { id: string; balance: number }[] = [];
      for (const row of chosen) {
        if (row.invoiceId) { items.push({ id: row.invoiceId, balance: row.amount }); continue; }
        const created = await tx.invoice.create({ data: {
          invoiceNumber: `FAC-${new Date().getFullYear()}-${randomUUID().toUpperCase()}`, studentId, academicYearId: plan.year.id,
          title: `Scolarité ${MONTH_LABEL(row.billingMonth)} - ${plan.enrollment.classroom.name}`, type: InvoiceType.TUITION, billingMonth: row.billingMonth,
          tuitionPeriodKey: `TUITION:${studentId}:${plan.year.id}:${row.billingMonth}`, amount: row.amount, paidAmount: 0, balance: row.amount, ...plan.discountFields,
          dueDate: new Date(), status: InvoiceStatus.UNPAID, createdById: author.id, createdByName: author.name, createdByRole: author.role,
        } });
        items.push({ id: created.id, balance: created.balance });
      }
      const span = chosen.length > 1 ? `${chosen[0].label} à ${chosen.at(-1)!.label}` : chosen[0].label;
      const payments = await this.finances.settleInTransaction(tx, items, { paymentMethod, reference, notes: notes || `Paiement de ${count} mois de scolarité (${span})` }, author, batchId);
      const total = payments.reduce((sum, row) => sum + row.amount, 0);
      await tx.businessAudit.create({ data: { action: 'TUITION_MONTHS_PAID', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ batchId, academicYear: plan.year.name, months: chosen.map(row => row.billingMonth), createdMonths: chosen.filter(row => !row.invoiceId).map(row => row.billingMonth), payments: payments.length, total, paymentMethod }) } });
      return { batchId, count: payments.length, total, createdMonths: chosen.filter(row => !row.invoiceId).length };
    }, { isolationLevel: 'Serializable', timeout: 30000 });
    return { ...result, receipt: await this.batchReceipt(batchId) };
  }

  /** Pays the chosen open invoices of a family's children together, with one family receipt. */
  async payFamily(parentId: string, data: { invoices?: { id: string; balance: number }[]; paymentMethod?: string; reference?: string; notes?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const paymentMethod = this.method(data?.paymentMethod);
    const reference = this.text(data?.reference, 'Référence'), notes = this.text(data?.notes, 'Notes');
    const items = Array.isArray(data?.invoices) ? data.invoices : [];
    if (!items.length || items.length > 300 || items.some(item => !item?.id || typeof item.id !== 'string' || !Number.isSafeInteger(item.balance) || item.balance <= 0)
      || new Set(items.map(item => item.id)).size !== items.length) throw new BadRequestException('Sélection de factures invalide.');
    const batchId = randomUUID();
    const result = await this.prisma.$transaction(async tx => {
      const owned = await tx.invoice.count({ where: { id: { in: items.map(item => item.id) }, cancelledAt: null, student: this.childrenWhere(parentId) } });
      if (owned !== items.length) throw new BadRequestException('Une facture n’appartient pas à un enfant de cette famille.');
      const payments = await this.finances.settleInTransaction(tx, items, { paymentMethod, reference, notes }, author, batchId);
      const total = payments.reduce((sum, row) => sum + row.amount, 0);
      await tx.businessAudit.create({ data: { action: 'FAMILY_PAYMENT_SETTLED', entityId: parentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ batchId, payments, total, paymentMethod }) } });
      return { batchId, count: payments.length, total };
    }, { timeout: 30000 });
    return { ...result, receipt: await this.batchReceipt(batchId) };
  }

  /** Everything needed to print (or print again) one grouped receipt. */
  async batchReceipt(batchId: string) {
    if (!batchId || typeof batchId !== 'string') throw new BadRequestException('Reçu introuvable.');
    const payments = await this.prisma.payment.findMany({ where: { batchId, cancelledAt: null }, orderBy: { createdAt: 'asc' }, include: {
      invoice: { select: { ...invoiceSelect, academicYear: { select: { name: true } }, student: { select: { id: true, firstName: true, lastName: true, matricule: true,
        parent: { select: { firstName: true, lastName: true, phone: true } },
        enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, select: { classroom: { select: { name: true } } } } } } } },
    } });
    if (!payments.length) throw new NotFoundException('Reçu introuvable ou annulé.');
    const first = payments[0];
    return {
      batchId, reference: `RG-${batchId.slice(0, 8).toUpperCase()}`, paymentDate: first.paymentDate, paymentMethod: first.paymentMethod,
      paymentReference: first.reference, receivedBy: first.receivedBy, receivedByRole: first.receivedByRole, academicYear: first.invoice.academicYear?.name || null,
      payer: first.invoice.student.parent,
      total: payments.reduce((sum, row) => sum + row.amount, 0),
      lines: payments.map(row => ({ paymentNumber: row.paymentNumber, amount: row.amount, invoiceNumber: row.invoice.invoiceNumber, title: row.invoice.title,
        type: row.invoice.type, billingMonth: row.invoice.billingMonth, student: { id: row.invoice.student.id, firstName: row.invoice.student.firstName,
          lastName: row.invoice.student.lastName, matricule: row.invoice.student.matricule, classroom: row.invoice.student.enrollments[0]?.classroom?.name || null } })),
    };
  }
}
