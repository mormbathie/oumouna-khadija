import { placeInGroup } from '../classes/class-groups.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, InvoiceType, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { registrationAdjustment, schoolFees, validateOptionsForClass, validatePersonalOptions } from '../school/school-options';
import { discountedTuition } from './tuition-discount';
import { currentBillingMonth } from './tuition-sync';
import { MONTH, createMissingTuition, monthKey, monthLabel, tuitionMonths } from './tuition-rules';

// Corrections of a pupil's school fees during the year: change of class (new monthly price from a
// chosen month), missing monthly invoices (pupil registered after the monthly generation), the date
// the pupil came to school, and pupils entered late in the application (present before being saved).

type Author = { id: string; name: string; role: string };
const ROLLBACK = Symbol('preview');
const dayText = (date: Date) => date.toISOString().slice(0, 10);

@Injectable()
export class TuitionAdjustmentsService {
  constructor(private readonly prisma: PrismaService) {}

  private reason(value: unknown) {
    const text = String(value ?? '').trim();
    if (text.length < 3) throw new BadRequestException('Indiquez le motif.');
    if (text.length > 500) throw new BadRequestException('Motif trop long (500 caractères au plus).');
    return text;
  }

  /** A date of the current school year, not in the future (AAAA-MM-JJ). */
  private schoolDay(value: unknown, year: { name: string; startDate: Date; endDate: Date }) {
    const text = String(value || '');
    const date = new Date(`${text}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || dayText(date) !== text) throw new BadRequestException('Date invalide (AAAA-MM-JJ).');
    if (date < new Date(`${dayText(year.startDate)}T00:00:00.000Z`) || date > year.endDate) throw new BadRequestException(`La date doit être dans l’année scolaire ${year.name}.`);
    if (text > dayText(new Date())) throw new BadRequestException('La date ne peut pas être dans le futur.');
    return date;
  }

  // ── Change of class ─────────────────────────────────────────────────────────────────────────

  /**
   * Preview (nothing written) or confirmation of a change of class: from the chosen month, the open
   * monthly invoices take the new class's price (with the pupil's options and yearly discount) and its
   * name; earlier months, months already paid and months paid beyond the new amount stay as they are.
   */
  async changeClass(studentId: string, body: { classroomId?: string; fromMonth?: string; adjustRegistration?: boolean; preview?: boolean; version?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const run = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`);
      const plan = await this.classChangePlan(tx, studentId, body);
      if (body.preview) return plan;
      if (!body.version || body.version !== plan.version) throw new ConflictException('Une facture de l’élève a changé depuis l’aperçu : refaites l’aperçu avant de confirmer.');
      const changed: string[] = [];
      for (const row of plan.months.filter(row => row.action === 'CHANGE')) {
        const invoice = plan.invoices.get(row.invoiceId)!;
        const balance = row.newAmount - invoice.paidAmount;
        await tx.invoice.update({ where: { id: invoice.id }, data: {
          amount: row.newAmount, balance, title: row.newTitle,
          grossAmount: plan.discountFields.discountAmount ? plan.grossAmount : null,
          discountAmount: Number(plan.discountFields.discountAmount || 0), discountType: null, discountReason: null, discountApprovedAt: null, discountApprovedById: null, discountApprovedByName: null,
          ...plan.discountFields,
          status: balance <= 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID,
        } });
        await this.audit(tx, invoice.id, author, plan, { invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth, previousAmount: invoice.amount, amount: row.newAmount, previousTitle: invoice.title, title: row.newTitle });
        changed.push(invoice.invoiceNumber);
      }
      if (plan.registration?.action === 'CHANGE') {
        const invoice = plan.registrationInvoice!;
        const balance = plan.registration.newAmount - invoice.paidAmount;
        await tx.invoice.update({ where: { id: invoice.id }, data: { grossAmount: plan.registration.grossAmount, amount: plan.registration.newAmount, balance, title: plan.registration.newTitle,
          registrationOptions: plan.registration.registrationOptions,
          status: balance <= 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID } });
        await this.audit(tx, invoice.id, author, plan, { invoiceNumber: invoice.invoiceNumber, registration: true, previousAmount: invoice.amount, amount: plan.registration.newAmount, previousTitle: invoice.title, title: plan.registration.newTitle });
        changed.push(invoice.invoiceNumber);
      }
      const moved = await tx.enrollment.update({ where: { id: plan.enrollmentId }, data: { classroomId: plan.to.id, registeredById: author.id, registeredByName: author.name, registeredByRole: author.role }, select: { studentId: true, academicYearId: true } });
      // The group of the old class is dropped; the pupil joins the new class's group of their sex, if there is one.
      await placeInGroup(tx, moved.studentId, moved.academicYearId);
      // The change itself, also when no invoice had to change.
      await this.audit(tx, studentId, author, plan, { enrollment: true, invoices: changed });
      return { ...plan, done: true, changedCount: changed.length };
    };
    const result = body.preview
      ? await this.prisma.$transaction(run, { isolationLevel: 'RepeatableRead' })
      : await this.prisma.$transaction(run, { isolationLevel: 'Serializable', timeout: 30000 });
    const { invoices, registrationInvoice, discountFields, grossAmount, enrollmentId, ...shown } = result as any;
    return shown;
  }

  private audit(tx: Prisma.TransactionClient, entityId: string, author: Author, plan: any, details: Record<string, unknown>) {
    return tx.businessAudit.create({ data: { action: 'STUDENT_CLASS_CHANGED', entityId, actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ label: `${plan.student} : ${plan.from.name} → ${plan.to.name}, nouveau tarif à partir de ${monthLabel(plan.fromMonth)}`, studentId: plan.studentId, from: plan.from.name, to: plan.to.name, fromMonth: plan.fromMonth, ...details }) } });
  }

  private async classChangePlan(tx: Prisma.TransactionClient, studentId: string, body: { classroomId?: string; fromMonth?: string; adjustRegistration?: boolean }) {
    const student = await tx.student.findUnique({ where: { id: studentId }, include: { departure: true,
      enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, include: { classroom: true, academicYear: true } } } });
    if (!student) throw new NotFoundException('Élève introuvable.');
    if (student.departure) throw new BadRequestException('Cet élève a quitté l’établissement.');
    const enrollment = student.enrollments[0];
    if (!enrollment) throw new BadRequestException('L’élève n’est pas inscrit pour l’année en cours.');
    const year = enrollment.academicYear;
    const to = await tx.classroom.findUnique({ where: { id: String(body.classroomId || '') } });
    if (!to) throw new BadRequestException('Choisissez la nouvelle classe.');
    if (to.academicYearId !== year.id) throw new BadRequestException('La nouvelle classe doit être de la même année scolaire.');
    if (to.id === enrollment.classroomId) throw new BadRequestException('L’élève est déjà dans cette classe.');
    const fromMonth = body.fromMonth || currentBillingMonth();
    if (!MONTH.test(fromMonth) || fromMonth < monthKey(year.startDate) || fromMonth > monthKey(year.endDate)) throw new BadRequestException(`Le mois doit être dans l’année scolaire ${year.name}.`);
    const registrationKind: 'NEW' | 'RENEWAL' = enrollment.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW';
    const profile = { ...student, registrationKind };
    validatePersonalOptions(profile);
    validateOptionsForClass(profile, to);

    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE "studentId" = ${studentId} AND "academicYearId" = ${year.id} AND "cancelledAt" IS NULL FOR UPDATE`);
    const all = await tx.invoice.findMany({ where: { studentId, academicYearId: year.id, cancelledAt: null }, orderBy: [{ billingMonth: 'asc' }, { createdAt: 'asc' }] });
    const grossAmount = schoolFees(profile, to).monthlyTuition;
    const priced = discountedTuition(grossAmount, await tx.tuitionDiscount.findFirst({ where: { studentId, academicYearId: year.id } }));
    const monthly = all.filter(row => row.type === InvoiceType.TUITION && row.billingMonth && row.billingMonth >= fromMonth);
    const months = monthly.map(invoice => {
      const newTitle = `Scolarité ${monthLabel(invoice.billingMonth!)} - ${to.name}`;
      const base = { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth!, label: monthLabel(invoice.billingMonth!), oldAmount: invoice.amount, paidAmount: invoice.paidAmount, newTitle };
      const keep = (reason: string) => ({ ...base, action: 'UNCHANGED' as const, newAmount: invoice.amount, reason });
      if (invoice.paidAmount > 0 && invoice.balance <= 0) return keep('déjà payé');
      if (invoice.discountRefundedAmount > 0) return keep('remboursement de réduction enregistré');
      if (priced.exempt || grossAmount <= 0) return keep('exonéré dans la nouvelle classe : à régler par la comptabilité');
      if (priced.amount < invoice.paidAmount) return keep('déjà payé au-delà du nouveau montant');
      if (priced.amount === invoice.amount && newTitle === invoice.title) return keep('même montant');
      return { ...base, action: 'CHANGE' as const, newAmount: priced.amount, reason: null };
    });
    let registration: any = null, registrationInvoice: typeof all[number] | null = null;
    if (body.adjustRegistration) {
      const rows = all.filter(row => row.type === InvoiceType.REGISTRATION);
      if (rows.length !== 1) throw new BadRequestException(rows.length ? 'Plusieurs factures d’inscription existent : faites vérifier le dossier.' : 'Aucune facture d’inscription à ajuster.');
      registrationInvoice = rows[0];
      const adjustment = registrationAdjustment(profile, profile, enrollment.classroom, to, registrationInvoice);
      const newAmount = adjustment.registrationFee - Number(registrationInvoice.discountAmount || 0);
      if (newAmount < registrationInvoice.paidAmount) throw new BadRequestException(`L’inscription de la nouvelle classe (${newAmount.toLocaleString('fr-FR')} F) est inférieure à ce qui est déjà payé (${registrationInvoice.paidAmount.toLocaleString('fr-FR')} F) : une régularisation comptable est nécessaire.`);
      const newTitle = `${registrationKind === 'RENEWAL' ? 'Réinscription' : 'Inscription'} - ${to.name}`;
      registration = { invoiceNumber: registrationInvoice.invoiceNumber, oldAmount: registrationInvoice.amount, newAmount, paidAmount: registrationInvoice.paidAmount,
        difference: newAmount - registrationInvoice.amount, grossAmount: adjustment.registrationFee, registrationOptions: adjustment.registrationOptions, newTitle,
        action: newAmount === registrationInvoice.amount && newTitle === registrationInvoice.title ? 'UNCHANGED' : 'CHANGE' };
    }
    // Fingerprint of every invoice of the year and of the enrollment: a change in between is refused.
    const version = createHash('sha256').update(JSON.stringify([enrollment.classroomId, to.id, fromMonth, Boolean(body.adjustRegistration),
      all.map(row => [row.id, row.amount, row.paidAmount, row.balance, row.title, row.updatedAt.getTime()])])).digest('hex').slice(0, 32);
    return {
      studentId, student: `${student.firstName} ${student.lastName}`, from: { id: enrollment.classroom.id, name: enrollment.classroom.name }, to: { id: to.id, name: to.name },
      fromMonth, fromLabel: monthLabel(fromMonth), monthlyAmount: priced.exempt ? 0 : priced.amount, months, registration, version,
      difference: months.filter(row => row.action === 'CHANGE').reduce((sum, row) => sum + row.newAmount - row.oldAmount, 0) + (registration?.action === 'CHANGE' ? registration.difference : 0),
      // Kept for the confirmation only (not sent back).
      enrollmentId: enrollment.id, invoices: new Map(monthly.map(row => [row.id, row])), registrationInvoice, discountFields: priced.fields as Record<string, unknown>, grossAmount,
    };
  }

  // ── Missing monthly invoices and the date the pupil came to school ───────────────────────────

  async missingMonths(studentId: string) {
    const plan = await tuitionMonths(this.prisma as unknown as Prisma.TransactionClient, studentId);
    return { studentId, entryDate: dayText(plan.enrollment.enrollmentDate), year: { id: plan.year.id, name: plan.year.name, start: dayText(plan.year.startDate), end: dayText(plan.year.endDate) },
      classroom: plan.enrollment.classroom.name, months: plan.months, missingTotal: plan.months.filter(row => row.status === 'MISSING').reduce((sum, row) => sum + row.amount, 0) };
  }

  async generateMissing(studentId: string, body: { months?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const months = Array.isArray(body?.months) ? body.months.map(String) : [];
    if (!months.length) throw new BadRequestException('Cochez au moins un mois.');
    if (months.length > 24) throw new BadRequestException('Trop de mois.');
    const result = await this.prisma.$transaction(async tx => {
      const created = await createMissingTuition(tx, { studentId, only: months, author });
      await tx.businessAudit.create({ data: { action: 'TUITION_MISSING_MONTHS_CREATED', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ label: `${created.plan.student.firstName} ${created.plan.student.lastName} : ${created.created.map(row => row.label).join(', ')}`, months: created.created, total: created.total }) } });
      return created;
    }, { isolationLevel: 'Serializable', timeout: 30000 });
    return { created: result.created, total: result.total, ...(await this.missingMonths(studentId)) };
  }

  /** Corrects the date the pupil came to school this year (it opens or closes the earlier months). */
  async setEntryDate(studentId: string, body: { date?: string; reason?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const reason = this.reason(body?.reason);
    await this.prisma.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`);
      const enrollment = await tx.enrollment.findFirst({ where: { studentId, academicYear: { isCurrent: true }, status: 'REGISTERED' }, include: { academicYear: true, student: { select: { firstName: true, lastName: true } } } });
      if (!enrollment) throw new BadRequestException('L’élève n’est pas inscrit pour l’année en cours.');
      const date = this.schoolDay(body?.date, enrollment.academicYear);
      if (dayText(date) === dayText(enrollment.enrollmentDate)) throw new BadRequestException('C’est déjà la date enregistrée.');
      await tx.enrollment.update({ where: { id: enrollment.id }, data: { enrollmentDate: date } });
      await tx.businessAudit.create({ data: { action: 'STUDENT_ENTRY_DATE_CORRECTED', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
        details: JSON.stringify({ label: `${enrollment.student.firstName} ${enrollment.student.lastName} : entrée le ${dayText(date)} (au lieu du ${dayText(enrollment.enrollmentDate)})`, previous: dayText(enrollment.enrollmentDate), date: dayText(date) }) } });
    });
    return this.missingMonths(studentId);
  }

  // ── Pupils entered late in the application ────────────────────────────────────────────────

  private async lateCandidates(tx: Prisma.TransactionClient, since?: Date) {
    const year = await tx.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Aucune année scolaire en cours.');
    const firstMonthEnd = new Date(Date.UTC(year.startDate.getUTCFullYear(), year.startDate.getUTCMonth() + 1, 0, 23, 59, 59, 999));
    const after = since && since > firstMonthEnd ? since : firstMonthEnd;
    const rows = await tx.enrollment.findMany({ where: { academicYearId: year.id, status: 'REGISTERED', enrollmentDate: { gt: after }, student: { status: 'ACTIVE', departure: { is: null } } },
      orderBy: [{ enrollmentDate: 'asc' }], include: { classroom: { select: { name: true } }, student: { select: { id: true, firstName: true, lastName: true, matricule: true,
        invoices: { where: { academicYearId: year.id, type: InvoiceType.TUITION, cancelledAt: null }, select: { billingMonth: true } } } } } });
    return { year, rows };
  }

  /** Pupils of the year whose entry is recorded after the first month of the year (and after `since`). */
  async lateEntries(query: { since?: string }) {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Aucune année scolaire en cours.');
    const since = query?.since ? this.schoolDay(query.since, year) : undefined;
    const { rows } = await this.lateCandidates(this.prisma as unknown as Prisma.TransactionClient, since);
    return { year: { name: year.name, start: dayText(year.startDate) }, students: rows.map(row => ({ id: row.student.id, name: `${row.student.firstName} ${row.student.lastName}`, matricule: row.student.matricule,
      classroom: row.classroom.name, entryDate: dayText(row.enrollmentDate), billedMonths: row.student.invoices.map(invoice => invoice.billingMonth).filter(Boolean).sort() })) };
  }

  /**
   * Brings the chosen pupils' entry back to `since` and creates their missing monthly invoices up to the
   * current month. The preview does all of it in a transaction that is undone at the end.
   */
  async fixLateEntries(body: { since?: string; reason?: string; studentIds?: unknown; preview?: boolean }, actor: ActingUser) {
    const author = actorStamp(actor);
    const reason = this.reason(body?.reason);
    const ids = Array.isArray(body?.studentIds) ? [...new Set(body.studentIds.map(String))] : [];
    if (!ids.length) throw new BadRequestException('Cochez au moins un élève.');
    if (ids.length > 300) throw new BadRequestException('300 élèves au plus à la fois.');
    let outcome: any = null;
    try {
      await this.prisma.$transaction(async tx => {
        const year = await tx.academicYear.findFirst({ where: { isCurrent: true } });
        if (!year) throw new BadRequestException('Aucune année scolaire en cours.');
        const since = this.schoolDay(body?.since, year);
        const { rows } = await this.lateCandidates(tx, since);
        const byStudent = new Map(rows.map(row => [row.studentId, row]));
        const results: any[] = [];
        for (const id of ids) {
          const row = byStudent.get(id);
          if (!row) {
            const name = await tx.student.findUnique({ where: { id }, select: { firstName: true, lastName: true } });
            throw new BadRequestException(`${name ? `${name.firstName} ${name.lastName}` : 'Un élève'} n’est pas enregistré après le ${dayText(since)} : rien à corriger.`);
          }
          await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${id} FOR UPDATE`);
          await tx.enrollment.update({ where: { id: row.id }, data: { enrollmentDate: since } });
          const created = await createMissingTuition(tx, { studentId: id, author });
          results.push({ id, name: `${row.student.firstName} ${row.student.lastName}`, matricule: row.student.matricule, classroom: row.classroom.name,
            previousEntry: dayText(row.enrollmentDate), months: created.created.map(({ billingMonth, label, amount }) => ({ billingMonth, label, amount })), total: created.total });
          if (!body.preview) await tx.businessAudit.create({ data: { action: 'STUDENT_LATE_ENTRY_CORRECTED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
            details: JSON.stringify({ label: `${row.student.firstName} ${row.student.lastName} : présent depuis le ${dayText(since)} (enregistré le ${dayText(row.enrollmentDate)}), ${created.created.length} mensualité(s) créée(s)`,
              previous: dayText(row.enrollmentDate), date: dayText(since), months: created.created, total: created.total }) } });
        }
        outcome = { preview: Boolean(body.preview), since: dayText(since), students: results, total: results.reduce((sum, row) => sum + row.total, 0), count: results.reduce((sum, row) => sum + row.months.length, 0) };
        if (body.preview) throw ROLLBACK;
      }, { isolationLevel: 'Serializable', timeout: 60000 });
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
    return outcome;
  }
}

