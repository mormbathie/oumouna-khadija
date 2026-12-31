import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { parentStudentScope } from '../auth/parent-scope';
import { ActingUser, actorStamp } from '../audit/actor';
import { banner, schoolLogo } from '../data-transfer/export-design';
import { PAYMENT_METHODS } from '../cashbook/cashbook.service';
import { schoolSettings } from '../settings/school-settings';

// Parents' association (APE). Its money is kept apart from the school's: contributions and
// movements live in their own tables and never appear in invoices, cash closings or school stats.
// A family is a parent record with at least one active child enrolled for the school year;
// two contributions are due EVERY MONTH (amounts set by the association):
//  - body lotion and shower gel: per BOARDING child only (1 000 F by default), a row with the child
//    (studentId) — day pupils do not use them and are never claimed;
//  - the association's fund: once per parent, every parent (1 000 F by default), a row without a child.
// Months run from the first contribution month (December 2026 for 2026-2027 — November is not
// claimed — or a later month set by the board) to the last month of the school year. Rows recorded before monthly contributions have
// no month: they count for the first contribution month.
export const DEFAULT_CHILD_FEE = 1000;
export const DEFAULT_FUND_FEE = 1000;
/** Monthly contributions started with this month: earlier months are never claimed. */
export const APE_MONTHLY_SINCE = '2026-12';
const fundKey = (academicYearId: string) => `ape.fund.${academicYearId}`;
const feeKey = (academicYearId: string) => `ape.contribution.${academicYearId}`;
const startKey = (academicYearId: string) => `ape.startMonth.${academicYearId}`;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const monthLabel = (key: string) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const monthOfDate = (value: Date) => `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}`;
/** Current month in Dakar (UTC+0). */
export const currentMonth = () => monthOfDate(new Date());
export function monthsBetween(first: string, last: string) {
  const months: string[] = [];
  let [year, month] = first.split('-').map(Number);
  while (`${year}-${String(month).padStart(2, '0')}` <= last && months.length < 36) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month++; if (month > 12) { month = 1; year++; }
  }
  return months;
}
type Status = 'PAID' | 'PARTIAL' | 'UNPAID';
const statusOf = (paid: number, due: number): Status => paid >= due ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (value: string) => DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString?.().slice(0, 10) === value;
const frDay = (value: Date) => `${String(value.getUTCDate()).padStart(2, '0')}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${value.getUTCFullYear()}`;
const clean = (value: unknown, max: number, label: string, required = false) => {
  const text = String(value ?? '').trim();
  if (required && !text) throw new BadRequestException(`${label} est obligatoire.`);
  if (text.length > max) throw new BadRequestException(`${label} : ${max} caractères au maximum.`);
  return text || null;
};
const amountOf = (value: unknown) => {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) throw new BadRequestException('Montant invalide (nombre entier de F CFA).');
  return amount;
};
const dayOf = (value: unknown) => {
  const text = String(value || '');
  let valid = false;
  try { valid = validDay(text); } catch { valid = false; }
  if (!valid) throw new BadRequestException('Date invalide.');
  if (new Date(`${text}T00:00:00Z`).getTime() > Date.now() + 24 * 3600 * 1000) throw new BadRequestException('La date ne peut pas être dans le futur.');
  return new Date(`${text}T12:00:00Z`);
};
const methodOf = (value: unknown) => {
  const method = String(value || 'CASH');
  if (!PAYMENT_METHODS[method]) throw new BadRequestException('Mode de paiement invalide.');
  return method;
};

@Injectable()
export class ApeService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      const moved = await this.moveNovemberToDecember();
      if (moved !== null) new Logger('ApeService').log(`Cotisations APE de novembre 2026 rattachées à décembre 2026 : ${moved}`);
      const moved2 = await this.moveNovemberOut();
      if (moved2 !== null) new Logger('ApeService').log(`Cotisations APE saisies pour novembre 2026 reportées sur le premier mois impayé : ${moved2}`);
      const cancelled = await this.cancelDayPupilHygiene();
      if (cancelled !== null) new Logger('ApeService').log(`Cotisations lait de corps et gel douche d’élèves externes annulées : ${cancelled}`);
    } catch (error) {
      new Logger('ApeService').error(`Rattachement des cotisations APE à décembre impossible : ${error}`);
    }
  }

  /**
   * The families who contribute this year: parents with a child enrolled — only the parents of a boarder
   * when the direction chose so (Réglages de l'école, on by default).
   */
  private async familyWhere(academicYearId: string): Promise<Prisma.ParentWhereInput> {
    const { apeBoardersOnly } = await schoolSettings(this.prisma);
    return { students: { some: { status: 'ACTIVE', departure: { is: null }, enrollments: { some: { academicYearId, status: 'REGISTERED' } }, ...(apeBoardersOnly ? { isBoarder: true } : {}) } } };
  }

  private async year(academicYearId?: string) {
    const year = academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: String(academicYearId) } })
      : await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Année scolaire introuvable.');
    return year;
  }

  private async setting(key: string, fallback: number) {
    const row = await this.prisma.appSetting.findUnique({ where: { key } });
    const value = Number(row?.value);
    return row && Number.isInteger(value) && value > 0 ? value : fallback;
  }

  /** Body lotion and shower gel, per child and per month. */
  private fee(academicYearId: string) { return this.setting(feeKey(academicYearId), DEFAULT_CHILD_FEE); }

  /** The association's fund, per parent and per month. */
  private fundFee(academicYearId: string) { return this.setting(fundKey(academicYearId), DEFAULT_FUND_FEE); }

  /** First month that may be claimed in a year: the later of its first month and December 2026. */
  private earliest(year: { startDate: Date; endDate: Date }) {
    const yearFirst = monthOfDate(year.startDate), yearLast = monthOfDate(year.endDate);
    const earliest = yearFirst > APE_MONTHLY_SINCE ? yearFirst : APE_MONTHLY_SINCE;
    return earliest > yearLast ? yearFirst : earliest; // years before monthly contributions
  }

  /**
   * Contribution months of a year: from the first contribution month (set by the board, never before
   * December 2026) to the year's last month.
   */
  private async calendar(year: { id: string; startDate: Date; endDate: Date }) {
    const yearLast = monthOfDate(year.endDate), earliest = this.earliest(year);
    const saved = (await this.prisma.appSetting.findUnique({ where: { key: startKey(year.id) } }))?.value;
    const start = saved && MONTH.test(saved) && saved >= earliest && saved <= yearLast ? saved : earliest;
    const months = monthsBetween(start, yearLast);
    const now = currentMonth();
    return { start, months, due: months.filter(month => month <= now), now, yearMonths: monthsBetween(earliest, yearLast) };
  }

  private chosenMonth(calendar: { months: string[]; due: string[] }, requested?: string) {
    if (requested && calendar.months.includes(requested)) return requested;
    return calendar.due.at(-1) || calendar.months[0];
  }

  /** Families of the year with what they paid month by month, plus the association's cash for the year. */
  async summary(academicYearId?: string, requestedMonth?: string, requester?: { userId?: string }) {
    const year = await this.year(academicYearId);
    const calendar = await this.calendar(year);
    const month = this.chosenMonth(calendar, requestedMonth);
    const [amount, fundAmount, years, parents, contributions, entries, assignments, collectors, settings] = await Promise.all([
      this.fee(year.id),
      this.fundFee(year.id),
      this.prisma.academicYear.findMany({ orderBy: { startDate: 'desc' }, select: { id: true, name: true, isCurrent: true } }),
      this.prisma.parent.findMany({
        where: await this.familyWhere(year.id),
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        select: { id: true, firstName: true, lastName: true, phone: true, whatsappPhone: true,
          students: { where: { status: 'ACTIVE', isBoarder: true, departure: { is: null }, enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' } } }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
            select: { id: true, firstName: true, lastName: true, enrollments: { where: { academicYearId: year.id }, select: { classroom: { select: { name: true } } } } } } },
      }),
      this.prisma.apeContribution.findMany({ where: { academicYearId: year.id }, orderBy: { paidOn: 'desc' } }),
      this.prisma.apeEntry.findMany({ where: { date: { gte: year.startDate, lte: new Date(year.endDate.getTime() + 24 * 3600 * 1000 - 1) } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
      this.prisma.apeAssignment.findMany({ select: { parentId: true, collectorId: true, collectorName: true } }),
      this.collectors(),
      schoolSettings(this.prisma),
    ]);
    const assignmentOf = new Map(assignments.map(row => [row.parentId, row]));
    const collectorNames = new Map(collectors.map(row => [row.id, row.name]));
    const rows = contributions.map(row => ({ ...row, month: row.month || calendar.start }));
    const active = rows.filter(row => !row.cancelledAt);
    // paid[child or "fund:" + parent][month]
    const paid = new Map<string, Map<string, number>>();
    for (const row of active) {
      const key = row.studentId || (row.parentId ? `fund:${row.parentId}` : '');
      if (!key) continue;
      const byMonth = paid.get(key) || new Map<string, number>();
      byMonth.set(row.month, (byMonth.get(row.month) || 0) + row.amount);
      paid.set(key, byMonth);
    }
    const line = (key: string, due: number) => {
      const byMonth = paid.get(key) || new Map<string, number>();
      const months = Object.fromEntries(calendar.months.map(m => [m, byMonth.get(m) || 0]));
      const monthPaid = months[month] || 0;
      const unpaidMonths = calendar.due.filter(m => (months[m] || 0) < due);
      return { months, paid: monthPaid, remaining: Math.max(0, due - monthPaid), status: statusOf(monthPaid, due),
        unpaidMonths, arrears: unpaidMonths.reduce((sum, m) => sum + Math.max(0, due - (months[m] || 0)), 0) };
    };
    const families = parents.map(parent => {
      const children = parent.students.map(student => ({ id: student.id, name: `${student.firstName} ${student.lastName}`,
        classroom: student.enrollments[0]?.classroom.name || '', ...line(student.id, amount) }));
      const fund = line(`fund:${parent.id}`, fundAmount);
      const due = amount * children.length + fundAmount;
      const monthPaid = children.reduce((sum, child) => sum + child.paid, 0) + fund.paid;
      const status: Status = fund.status === 'PAID' && children.every(child => child.status === 'PAID') ? 'PAID' : monthPaid > 0 ? 'PARTIAL' : 'UNPAID';
      return {
        parentId: parent.id, name: `${parent.firstName} ${parent.lastName}`.trim(), phone: parent.whatsappPhone || parent.phone,
        collector: assignmentOf.has(parent.id) ? { id: assignmentOf.get(parent.id)!.collectorId, name: collectorNames.get(assignmentOf.get(parent.id)!.collectorId) || assignmentOf.get(parent.id)!.collectorName } : null,
        children, fund, due, paid: monthPaid, remaining: Math.max(0, due - monthPaid), status,
        arrears: fund.arrears + children.reduce((sum, child) => sum + child.arrears, 0),
        contributions: rows.filter(row => row.parentId === parent.id),
      };
    });
    const pupils = families.flatMap(family => family.children);
    const ofMonth = active.filter(row => row.month === month);
    const hygieneCollected = ofMonth.filter(row => row.studentId).reduce((sum, row) => sum + row.amount, 0);
    const fundCollected = ofMonth.filter(row => !row.studentId).reduce((sum, row) => sum + row.amount, 0);
    const collected = active.reduce((sum, row) => sum + row.amount, 0);
    const liveEntries = entries.filter(entry => !entry.cancelledAt);
    const otherIncome = liveEntries.filter(entry => entry.direction === 'IN').reduce((sum, entry) => sum + entry.amount, 0);
    const expenses = liveEntries.filter(entry => entry.direction === 'OUT').reduce((sum, entry) => sum + entry.amount, 0);
    const monthlyDue = amount * pupils.length + fundAmount * families.length;
    return {
      year: { id: year.id, name: year.name }, years, amount, fundAmount, contributions: rows, entries, families, boardersOnly: settings.apeBoardersOnly,
      collectors, me: requester?.userId ? String(requester.userId) : null,
      month, monthLabel: monthLabel(month), startMonth: calendar.start,
      months: calendar.months.map(key => ({ key, label: monthLabel(key), due: calendar.due.includes(key) })),
      yearMonths: calendar.yearMonths.map(key => ({ key, label: monthLabel(key) })),
      totals: {
        // The chosen month
        families: families.length, paid: families.filter(f => f.status === 'PAID').length, partial: families.filter(f => f.status === 'PARTIAL').length, unpaid: families.filter(f => f.status === 'UNPAID').length,
        pupils: pupils.length, pupilsPaid: pupils.filter(child => child.status === 'PAID').length,
        familiesFundPaid: families.filter(f => f.fund.status === 'PAID').length,
        hygieneExpected: amount * pupils.length, hygieneCollected, fundExpected: fundAmount * families.length, fundCollected,
        expected: monthlyDue, monthCollected: hygieneCollected + fundCollected,
        // The year to date and the association's cash
        dueMonths: calendar.due.length, expectedToDate: monthlyDue * calendar.due.length,
        arrears: families.reduce((sum, family) => sum + family.arrears, 0),
        collected, otherIncome, expenses, balance: collected + otherIncome - expenses,
      },
    };
  }

  /** Sets the monthly amounts (per child and/or per parent) and/or the first contribution month of the year. */
  async setAmount(body: { academicYearId?: string; amount?: unknown; fundAmount?: unknown; startMonth?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const year = await this.year(body.academicYearId);
    const changes: [string, string][] = [];
    for (const [field, key, label] of [['amount', feeKey(year.id), 'par élève'], ['fundAmount', fundKey(year.id), 'par parent']] as const) {
      if (body[field] === undefined || body[field] === null || body[field] === '') continue;
      const value = Number(body[field]);
      if (!Number.isInteger(value) || value <= 0 || value > 10_000_000) throw new BadRequestException(`Montant de cotisation ${label} invalide.`);
      changes.push([key, String(value)]);
    }
    if (body.startMonth !== undefined && body.startMonth !== null && body.startMonth !== '') {
      const start = String(body.startMonth);
      if (!MONTH.test(start) || start < this.earliest(year) || start > monthOfDate(year.endDate)) throw new BadRequestException(`Premier mois invalide : choisissez un mois de ${monthLabel(this.earliest(year))} à ${monthLabel(monthOfDate(year.endDate))}.`);
      changes.push([startKey(year.id), start]);
    }
    if (!changes.length) throw new BadRequestException('Indiquez un montant ou le premier mois.');
    for (const [key, value] of changes) {
      await this.prisma.appSetting.upsert({ where: { key }, create: { key, value, updatedByName: author.name }, update: { value, updatedByName: author.name } });
    }
    await this.audit('APE_CONTRIBUTION_AMOUNT_SET', year.id, author, { year: year.name, ...Object.fromEntries(changes) });
    return this.summary(year.id);
  }

  private checkMonths(calendar: { months: string[]; start: string }, value: unknown, single?: unknown) {
    const requested = Array.isArray(value) ? value.map(String) : single ? [String(single)] : [];
    const months = [...new Set(requested)].sort();
    if (!months.length) throw new BadRequestException('Choisissez le ou les mois payés.');
    const outside = months.filter(month => !calendar.months.includes(month));
    if (outside.length) throw new BadRequestException(`Mois hors de la période des cotisations (${monthLabel(calendar.start)} à ${monthLabel(calendar.months.at(-1)!)}) : ${outside.map(m => MONTH.test(m) ? monthLabel(m) : m).join(', ')}.`);
    return months;
  }

  /**
   * Records, inside a transaction, what one family still owes for the chosen months: the chosen
   * children and/or the parent's fund. Returns null when nothing is due (allowEmpty), otherwise throws.
   */
  private async contributeIn(tx: Prisma.TransactionClient, ctx: { year: { id: string; name: string }; calendar: { start: string }; fee: number; fundFee: number; months: string[]; families: Prisma.ParentWhereInput; boardersOnly: boolean;
    paidOn: Date; paymentMethod: string; note: string | null; author: { id: string; name: string; role: string } },
    family: { parentId: string; studentIds: string[] | 'ALL'; includeFund: boolean }, allowEmpty = false) {
    const { year, calendar, fee, fundFee, months, author } = ctx;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`APE:${year.id}:${family.parentId}`}))`;
    const enrolled = { status: 'ACTIVE' as const, departure: { is: null }, enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' as const } } };
    const studentIds = family.studentIds === 'ALL' ? undefined : family.studentIds;
    const parent = await tx.parent.findFirst({ where: { id: family.parentId, ...ctx.families },
      include: { students: { where: { ...(studentIds ? { id: { in: studentIds } } : {}), ...enrolled, isBoarder: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], select: { id: true, firstName: true, lastName: true } } } });
    if (!parent) throw new BadRequestException(ctx.boardersOnly ? 'Cette famille n’a pas d’élève interne cette année : seuls les parents d’internes cotisent à l’APE.' : 'Famille introuvable pour cette année scolaire.');
    if (studentIds && parent.students.length !== studentIds.length) throw new BadRequestException('Un des enfants choisis n’est pas un élève interne inscrit de cette famille : le lait de corps et gel douche concernent seulement les internes.');
    const children = parent.students.map(student => student.id);
    const previous = await tx.apeContribution.findMany({ where: { academicYearId: year.id, cancelledAt: null, OR: [{ studentId: { in: children } }, { parentId: parent.id, studentId: null }] },
      select: { studentId: true, month: true, amount: true } });
    const paidFor = (studentId: string | null, month: string) => previous
      .filter(row => row.studentId === studentId && (row.month || calendar.start) === month).reduce((sum, row) => sum + row.amount, 0);
    const parentName = `${parent.firstName} ${parent.lastName}`.trim();
    const lines: { studentId: string | null; studentName: string | null; month: string; amount: number }[] = [];
    const settled: string[] = [];
    for (const month of months) {
      if (family.includeFund) {
        const due = Math.max(0, fundFee - paidFor(null, month));
        if (due) lines.push({ studentId: null, studentName: null, month, amount: due }); else settled.push(`caisse de l’APE (${monthLabel(month)})`);
      }
      for (const child of parent.students) {
        const name = `${child.firstName} ${child.lastName}`;
        const due = Math.max(0, fee - paidFor(child.id, month));
        if (due) lines.push({ studentId: child.id, studentName: name, month, amount: due }); else settled.push(`${name} (${monthLabel(month)})`);
      }
    }
    if (!lines.length) {
      if (allowEmpty) return null;
      if (family.includeFund && studentIds && !studentIds.length) throw new BadRequestException(`La cotisation de la caisse de l’APE est déjà payée pour ce parent : ${months.map(monthLabel).join(', ')}.`);
      throw new BadRequestException(`Cotisation déjà payée pour : ${settled.join(', ')}.`);
    }
    const base = `APE-${ctx.paidOn.getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const rows: Awaited<ReturnType<typeof tx.apeContribution.create>>[] = [];
    for (const line of lines) {
      rows.push(await tx.apeContribution.create({ data: {
        number: lines.length > 1 ? `${base}-${rows.length + 1}` : base, parentId: parent.id, parentName,
        studentId: line.studentId, studentName: line.studentName, academicYearId: year.id, month: line.month,
        amount: line.amount, paidOn: ctx.paidOn, paymentMethod: ctx.paymentMethod, note: ctx.note, actorId: author.id, actorName: author.name,
      } }));
    }
    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    await tx.businessAudit.create({ data: { action: 'APE_CONTRIBUTION_RECORDED', entityId: rows[0].id, actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ number: base, parent: parentName, months: months.map(monthLabel), fund: rows.filter(row => !row.studentId).reduce((sum, row) => sum + row.amount, 0),
        children: [...new Set(rows.filter(row => row.studentId).map(row => row.studentName))], amount: total, year: year.name, alreadyPaid: settled }) } });
    return { number: base, parentId: parent.id, parentName, paidOn: ctx.paidOn, paymentMethod: ctx.paymentMethod, note: ctx.note, actorName: author.name, yearName: year.name, amount: total, months, alreadyPaid: settled, rows };
  }

  private async contributionContext(body: { academicYearId?: string; paidOn?: string; paymentMethod?: string; note?: string; months?: unknown; month?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const year = await this.year(body.academicYearId);
    const calendar = await this.calendar(year);
    const paidOn = dayOf(body.paidOn), paymentMethod = methodOf(body.paymentMethod);
    const note = clean(body.note, 300, 'La note');
    const months = this.checkMonths(calendar, body.months, body.month);
    const [fee, fundFee, families, settings] = await Promise.all([this.fee(year.id), this.fundFee(year.id), this.familyWhere(year.id), schoolSettings(this.prisma)]);
    return { year, calendar, fee, fundFee, months, paidOn, paymentMethod, note, author, families, boardersOnly: settings.apeBoardersOnly };
  }

  /**
   * Records the contribution of the chosen children (and/or the parent's fund) of one family for the
   * chosen months: for each child and month, what is still due. One receipt, one line per child and month.
   */
  async createContribution(body: { parentId?: string; studentIds?: unknown; includeFund?: unknown; months?: unknown; month?: unknown; academicYearId?: string; paidOn?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const studentIds = Array.isArray(body.studentIds) ? [...new Set(body.studentIds.map(String))] : [];
    const includeFund = body.includeFund === true;
    if ((!studentIds.length && !includeFund) || studentIds.length > 30) throw new BadRequestException('Choisissez la cotisation de la caisse et/ou le ou les enfants concernés.');
    const ctx = await this.contributionContext(body, actor);
    return this.prisma.$transaction(tx => this.contributeIn(tx, ctx, { parentId: String(body.parentId || ''), studentIds, includeFund }) as Promise<NonNullable<Awaited<ReturnType<ApeService['contributeIn']>>>>);
  }

  /**
   * Collection in batch: for each chosen family, everything still due for the chosen months (the
   * parent's fund and every enrolled child). Families with nothing due are skipped. All or nothing;
   * one receipt per family.
   */
  async createBatch(body: { parentIds?: unknown; months?: unknown; month?: unknown; academicYearId?: string; paidOn?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const parentIds = Array.isArray(body.parentIds) ? [...new Set(body.parentIds.map(String))] : [];
    if (!parentIds.length) throw new BadRequestException('Choisissez au moins une famille.');
    if (parentIds.length > 300) throw new BadRequestException('300 familles au maximum par lot.');
    const ctx = await this.contributionContext(body, actor);
    const result = await this.prisma.$transaction(async tx => {
      const receipts: NonNullable<Awaited<ReturnType<ApeService['contributeIn']>>>[] = [];
      const skipped: string[] = [];
      for (const parentId of parentIds) {
        const receipt = await this.contributeIn(tx, ctx, { parentId, studentIds: 'ALL', includeFund: true }, true);
        if (receipt) receipts.push(receipt);
        else skipped.push((await tx.parent.findUnique({ where: { id: parentId }, select: { firstName: true, lastName: true } }).then(p => p ? `${p.firstName} ${p.lastName}`.trim() : parentId)));
      }
      return { receipts, skipped };
    }, { timeout: 60_000, maxWait: 10_000 });
    if (!result.receipts.length) throw new BadRequestException(`Rien à encaisser : ces familles sont déjà à jour pour ${ctx.months.map(monthLabel).join(', ')}.`);
    return { ...result, months: ctx.months, amount: result.receipts.reduce((sum, receipt) => sum + receipt.amount, 0), yearName: ctx.year.name };
  }

  /** The people who collect: accounts of the association's board. */
  async collectors() {
    const users = await this.prisma.user.findMany({ where: { roles: { has: 'ASSOCIATION_PARENTS' }, keycloakId: { not: null } },
      select: { keycloakId: true, firstName: true, lastName: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
    return users.map(user => ({ id: user.keycloakId!, name: `${user.firstName} ${user.lastName}`.trim() }));
  }

  /** Puts families on a collector's list (collectorId null: off any list). */
  async assign(body: { parentIds?: unknown; collectorId?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const parentIds = Array.isArray(body.parentIds) ? [...new Set(body.parentIds.map(String))] : [];
    if (!parentIds.length || parentIds.length > 500) throw new BadRequestException('Choisissez les familles à attribuer.');
    const collectorId = body.collectorId ? String(body.collectorId) : null;
    let collectorName = '';
    if (collectorId) {
      const collector = (await this.collectors()).find(row => row.id === collectorId);
      if (!collector) throw new BadRequestException('Cette personne n’est pas membre du bureau de l’APE.');
      collectorName = collector.name;
    }
    const known = await this.prisma.parent.count({ where: { id: { in: parentIds } } });
    if (known !== parentIds.length) throw new BadRequestException('Une des familles est introuvable.');
    await this.prisma.$transaction(async tx => {
      if (!collectorId) { await tx.apeAssignment.deleteMany({ where: { parentId: { in: parentIds } } }); return; }
      for (const parentId of parentIds) {
        await tx.apeAssignment.upsert({ where: { parentId }, create: { parentId, collectorId, collectorName, assignedByName: author.name }, update: { collectorId, collectorName, assignedByName: author.name } });
      }
    });
    await this.audit('APE_ASSIGNMENT_SET', collectorId || 'none', author, { collector: collectorName || null, families: parentIds.length });
    return { assigned: parentIds.length, collectorId, collectorName };
  }

  /**
   * Splits the families of the year evenly between the collectors, in alphabetical order (each one
   * gets a block: A–F, G–N…). onlyUnassigned keeps the lists already made and shares out the others.
   * preview: nothing saved, the plan is returned.
   */
  async distribute(body: { academicYearId?: string; collectorIds?: unknown; onlyUnassigned?: unknown; preview?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const year = await this.year(body.academicYearId);
    const all = await this.collectors();
    const wanted = Array.isArray(body.collectorIds) ? body.collectorIds.map(String) : all.map(row => row.id);
    const collectors = all.filter(row => wanted.includes(row.id));
    if (!collectors.length) throw new BadRequestException('Aucun membre du bureau de l’APE : donnez d’abord un compte « bureau de l’APE » aux personnes qui encaissent.');
    const parents = await this.prisma.parent.findMany({
      where: await this.familyWhere(year.id),
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], select: { id: true, firstName: true, lastName: true },
    });
    const assigned = new Set((await this.prisma.apeAssignment.findMany({ select: { parentId: true } })).map(row => row.parentId));
    const families = (body.onlyUnassigned === true ? parents.filter(parent => !assigned.has(parent.id)) : parents)
      .map(parent => ({ id: parent.id, name: `${parent.lastName} ${parent.firstName}`.trim() }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
    if (!families.length) throw new BadRequestException('Aucune famille à répartir.');
    const size = Math.floor(families.length / collectors.length), extra = families.length % collectors.length;
    let start = 0;
    const plan = collectors.map((collector, index) => {
      const block = families.slice(start, start + size + (index < extra ? 1 : 0));
      start += block.length;
      return { collectorId: collector.id, collectorName: collector.name, count: block.length,
        from: block[0]?.name || '', to: block.at(-1)?.name || '', parentIds: block.map(family => family.id) };
    });
    if (body.preview === true) return { preview: true, families: families.length, plan: plan.map(({ parentIds, ...row }) => row) };
    await this.prisma.$transaction(async tx => {
      for (const block of plan) for (const parentId of block.parentIds) {
        await tx.apeAssignment.upsert({ where: { parentId }, create: { parentId, collectorId: block.collectorId, collectorName: block.collectorName, assignedByName: author.name },
          update: { collectorId: block.collectorId, collectorName: block.collectorName, assignedByName: author.name } });
      }
    }, { timeout: 60_000, maxWait: 10_000 });
    await this.audit('APE_ASSIGNMENT_SET', 'distribution', author, { distribution: plan.map(block => `${block.collectorName} : ${block.count} (${block.from} → ${block.to})`), families: families.length });
    return { preview: false, families: families.length, plan: plan.map(({ parentIds, ...row }) => row) };
  }

  /**
   * One-off correction (December 2026): the contributions recorded before monthly contributions, and
   * those recorded for November 2026, were in fact December's — November had not been collected yet.
   * Runs once (marked in the settings), recorded in the audit log.
   */
  async moveNovemberToDecember() {
    const key = 'ape.migration.2026-11-to-2026-12';
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      if (await tx.appSetting.findUnique({ where: { key } })) return null;
      const years = await tx.academicYear.findMany({ where: { startDate: { lte: new Date('2026-11-30T23:59:59Z') }, endDate: { gte: new Date('2026-12-01T00:00:00Z') } }, select: { id: true } });
      const moved = years.length ? await tx.apeContribution.updateMany({ where: { academicYearId: { in: years.map(year => year.id) }, OR: [{ month: null }, { month: '2026-11' }] }, data: { month: '2026-12' } }) : { count: 0 };
      await tx.appSetting.create({ data: { key, value: String(moved.count), updatedByName: 'Correction automatique' } });
      await tx.businessAudit.create({ data: { action: 'APE_CONTRIBUTIONS_MOVED_TO_DECEMBER', entityId: key, actorId: 'system', actorName: 'Correction automatique', actorRole: 'SYSTEME',
        details: JSON.stringify({ from: 'novembre 2026 (et cotisations sans mois)', to: 'décembre 2026', contributions: moved.count }) } });
      return moved.count;
    });
  }

  /**
   * One-off correction (December 2026): body lotion and shower gel concern boarders only. The
   * contributions already recorded for a day pupil are cancelled (reason given on each receipt), so
   * they leave the association's cash. Runs once (marked in the settings), recorded in the audit log.
   */
  async cancelDayPupilHygiene() {
    const key = 'ape.migration.hygiene-boarders-only';
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      if (await tx.appSetting.findUnique({ where: { key } })) return null;
      const dayPupils = (await tx.student.findMany({ where: { isBoarder: false }, select: { id: true } })).map(student => student.id);
      const rows = dayPupils.length ? await tx.apeContribution.findMany({ where: { cancelledAt: null, studentId: { in: dayPupils } }, select: { id: true, number: true, amount: true, studentName: true, parentName: true } }) : [];
      if (rows.length) await tx.apeContribution.updateMany({ where: { id: { in: rows.map(row => row.id) } }, data: {
        cancelledAt: new Date(), cancelledByName: 'Correction automatique',
        cancellationReason: 'Élève externe : le lait de corps et gel douche concernent seulement les élèves internes.' } });
      await tx.appSetting.create({ data: { key, value: String(rows.length), updatedByName: 'Correction automatique' } });
      await tx.businessAudit.create({ data: { action: 'APE_DAY_PUPIL_HYGIENE_CANCELLED', entityId: key, actorId: 'system', actorName: 'Correction automatique', actorRole: 'SYSTEME',
        details: JSON.stringify({ label: `${rows.length} cotisation(s) lait de corps et gel douche d’élèves externes annulée(s) : ${rows.reduce((sum, row) => sum + row.amount, 0)} F`,
          contributions: rows.length, amount: rows.reduce((sum, row) => sum + row.amount, 0), receipts: rows.map(row => `${row.number} · ${row.studentName || ''} (${row.parentName}) · ${row.amount} F`) }) } });
      return rows.length;
    });
  }

  /** A parent's view: month by month, the contribution of each of his children and his fund this year, read only. */
  async forParent(requester: any) {
    const year = await this.year();
    const calendar = await this.calendar(year);
    const scope = await parentStudentScope(this.prisma, requester);
    // eslint-disable-next-line prefer-const
    let [fee, fundFee, students] = await Promise.all([
      this.fee(year.id),
      this.fundFee(year.id),
      this.prisma.student.findMany({ where: { AND: [scope, { status: 'ACTIVE', departure: { is: null }, enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' } } }] },
        select: { id: true, firstName: true, lastName: true, parentId: true, isBoarder: true }, orderBy: { firstName: 'asc' } }),
    ]);
    // Only the main responsible of a child contributes (not every parent or guardian listed):
    // a guardian's account shows what the child's main responsible owes.
    const account = requester?.userId ? await this.prisma.user.findUnique({ where: { keycloakId: String(requester.userId) }, select: { parentId: true } }) : null;
    const parentId = (account?.parentId && students.some(student => student.parentId === account.parentId) ? account.parentId : students.find(student => student.parentId)?.parentId) || null;
    const payer = parentId ? await this.prisma.parent.findUnique({ where: { id: parentId }, select: { firstName: true, lastName: true } }) : null;
    students = students.filter(student => student.parentId === parentId);
    // Body lotion and shower gel: boarders only. The parent's fund: every parent, or only the parents
    // of a boarder when the direction chose so (then a parent of day pupils owes nothing).
    const boarders = students.filter(student => student.isBoarder);
    const { apeBoardersOnly } = await schoolSettings(this.prisma);
    if (apeBoardersOnly && !boarders.length) fundFee = 0;
    const select = { id: true, number: true, studentId: true, month: true, amount: true, paidOn: true, paymentMethod: true, actorName: true };
    const withMonth = <T extends { month: string | null }>(row: T) => ({ ...row, month: row.month || calendar.start, monthLabel: monthLabel(row.month || calendar.start) });
    const fundRows = (parentId ? await this.prisma.apeContribution.findMany({ where: { academicYearId: year.id, parentId, studentId: null, cancelledAt: null }, orderBy: { paidOn: 'desc' }, select }) : []).map(withMonth);
    const rows = (await this.prisma.apeContribution.findMany({ where: { academicYearId: year.id, studentId: { in: boarders.map(student => student.id) }, cancelledAt: null }, orderBy: { paidOn: 'desc' }, select })).map(withMonth);
    // Up to now: the months already due (from the first contribution month to the current month).
    const account_ = (receipts: { month: string; amount: number }[], due: number) => {
      const months = calendar.due.map(month => {
        const paid = receipts.filter(row => row.month === month).reduce((sum, row) => sum + row.amount, 0);
        return { month, label: monthLabel(month), paid, status: statusOf(paid, due) };
      });
      const paid = months.reduce((sum, row) => sum + Math.min(row.paid, due), 0);
      const owed = due * months.length;
      return { months, paid, due: owed, remaining: Math.max(0, owed - paid), status: owed === 0 ? 'PAID' as Status : statusOf(paid, owed) };
    };
    const fund = { amount: fundFee, ...account_(fundRows, fundFee), receipts: fundRows };
    const children = boarders.map(student => {
      const receipts = rows.filter(row => row.studentId === student.id);
      return { id: student.id, name: `${student.firstName} ${student.lastName}`, ...account_(receipts, fee), receipts };
    });
    return { year: { id: year.id, name: year.name }, amount: fee, payer: payer ? `${payer.firstName} ${payer.lastName}`.trim() : null, isPayer: Boolean(account?.parentId && account.parentId === parentId), startMonth: calendar.start, startLabel: monthLabel(calendar.start),
      monthsDue: calendar.due.map(month => ({ month, label: monthLabel(month) })), fund, children,
      due: fund.due + children.reduce((sum, child) => sum + child.due, 0), paid: fund.paid + children.reduce((sum, child) => sum + child.paid, 0) };
  }

  async cancelContribution(id: string, reason: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const text = clean(reason, 300, 'Le motif', true)!;
    const row = await this.prisma.apeContribution.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Cotisation introuvable.');
    if (row.cancelledAt) throw new BadRequestException('Cette cotisation est déjà annulée.');
    const updated = await this.prisma.apeContribution.update({ where: { id }, data: { cancelledAt: new Date(), cancellationReason: text, cancelledByName: author.name } });
    await this.audit('APE_CONTRIBUTION_CANCELLED', id, author, { number: row.number, amount: row.amount, reason: text });
    return updated;
  }

  async createEntry(body: { direction?: string; label?: string; amount?: unknown; date?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const direction = String(body.direction || '');
    if (!['IN', 'OUT'].includes(direction)) throw new BadRequestException('Indiquez s’il s’agit d’une dépense ou d’une entrée.');
    const date = dayOf(body.date);
    const entry = await this.prisma.apeEntry.create({ data: {
      number: `APE-${direction === 'IN' ? 'ENT' : 'DEP'}-${date.getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`, direction,
      label: clean(body.label, 200, 'Le libellé', true)!, amount: amountOf(body.amount), date, paymentMethod: methodOf(body.paymentMethod),
      note: clean(body.note, 300, 'La note'), actorId: author.id, actorName: author.name,
    } });
    await this.audit('APE_ENTRY_RECORDED', entry.id, author, { number: entry.number, direction, amount: entry.amount, label: entry.label });
    return entry;
  }

  async cancelEntry(id: string, reason: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const text = clean(reason, 300, 'Le motif', true)!;
    const row = await this.prisma.apeEntry.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Opération introuvable.');
    if (row.cancelledAt) throw new BadRequestException('Cette opération est déjà annulée.');
    const updated = await this.prisma.apeEntry.update({ where: { id }, data: { cancelledAt: new Date(), cancellationReason: text, cancelledByName: author.name } });
    await this.audit('APE_ENTRY_CANCELLED', id, author, { number: row.number, amount: row.amount, reason: text });
    return updated;
  }

  /** Excel: one sheet with every family and its status, one sheet with the association's cash. */
  async workbook(academicYearId?: string) {
    const data = await this.summary(academicYearId);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Institut Oumouna Khadija'; wb.title = 'Association des parents d’élèves'; wb.created = new Date();
    const logo = schoolLogo(wb);
    const border = { style: 'thin' as const, color: { argb: 'FFDCE8E1' } };
    const table = (sheet: ExcelJS.Worksheet, columns: { label: string; width: number; money?: boolean }[], rows: unknown[][]) => {
      sheet.columns = columns.map(column => ({ width: column.width }));
      const header = sheet.getRow(6);
      columns.forEach((column, index) => {
        const cell = header.getCell(index + 1);
        cell.value = column.label; cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } }; cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      });
      header.height = 24;
      rows.forEach((values, rowIndex) => {
        const row = sheet.getRow(7 + rowIndex);
        values.forEach((value, index) => {
          const cell = row.getCell(index + 1);
          cell.value = value as any; cell.font = { name: 'Calibri', size: 11 }; cell.border = { top: border, bottom: border, left: border, right: border };
          cell.alignment = { vertical: 'middle', wrapText: true, horizontal: columns[index].money ? 'right' : 'left' };
          if (columns[index].money) cell.numFmt = '#,##0';
          if (rowIndex % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F8F5' } };
        });
      });
      if (rows.length) sheet.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: columns.length } };
      sheet.pageSetup = { ...sheet.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '6:6' };
    };
    const families = wb.addWorksheet('Cotisations', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    banner(families, 6 + data.months.length, `COTISATIONS MENSUELLES APE — ${data.year.name}`, `Chaque mois : lait de corps et gel douche ${data.amount.toLocaleString('fr-FR')} F par élève · caisse APE ${data.fundAmount.toLocaleString('fr-FR')} F par parent · de ${monthLabel(data.months[0].key)} à ${monthLabel(data.months.at(-1)!.key)} · reste dû à ce jour ${data.totals.arrears.toLocaleString('fr-FR')} F`, logo);
    // One line per parent fund and per child, one column per month (amount paid that month).
    table(families, [{ label: 'Parent', width: 26 }, { label: 'Téléphone', width: 16 }, { label: 'Cotisation', width: 30 }, { label: 'Classe', width: 12 },
      ...data.months.map(month => ({ label: month.label.replace(/^(\S{3,4})\S*/, '$1.'), width: 10, money: true })), { label: 'Reste dû à ce jour (F CFA)', width: 16, money: true }, { label: 'Mois impayés', width: 26 }],
      data.families.flatMap(family => [
        [family.name, family.phone, 'Caisse de l’APE (par parent)', '', ...data.months.map(month => family.fund.months[month.key] || null), family.fund.arrears, family.fund.unpaidMonths.map(monthLabel).join(', ')],
        ...family.children.map(child => [family.name, family.phone, `Lait de corps et gel douche — ${child.name}`, child.classroom, ...data.months.map(month => child.months[month.key] || null), child.arrears, child.unpaidMonths.map(monthLabel).join(', ')]),
      ]));
    const cash = wb.addWorksheet('Caisse APE', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    banner(cash, 6, `CAISSE DE L’APE — ${data.year.name}`, `Cotisations ${data.totals.collected.toLocaleString('fr-FR')} F · autres entrées ${data.totals.otherIncome.toLocaleString('fr-FR')} F · dépenses ${data.totals.expenses.toLocaleString('fr-FR')} F · solde ${data.totals.balance.toLocaleString('fr-FR')} F`, logo);
    const movements = [
      ...data.contributions.filter(row => !row.cancelledAt).map(row => ({ date: row.paidOn, number: row.number, label: `${row.studentName ? `Lait de corps et gel douche — ${row.studentName} (${row.parentName})` : `Caisse de l’APE — ${row.parentName}`} · ${monthLabel(row.month)}`, method: row.paymentMethod, income: row.amount, expense: null as number | null })),
      ...data.entries.filter(row => !row.cancelledAt).map(row => ({ date: row.date, number: row.number, label: row.label + (row.note ? ` (${row.note})` : ''), method: row.paymentMethod, income: row.direction === 'IN' ? row.amount : null, expense: row.direction === 'OUT' ? row.amount : null })),
    ].sort((a, b) => a.date.getTime() - b.date.getTime());
    table(cash, [{ label: 'Date', width: 12 }, { label: 'N°', width: 20 }, { label: 'Libellé', width: 40 }, { label: 'Mode', width: 15 }, { label: 'Entrée (F CFA)', width: 15, money: true }, { label: 'Dépense (F CFA)', width: 15, money: true }],
      [...movements.map(row => [frDay(row.date), row.number, row.label, PAYMENT_METHODS[row.method] || row.method, row.income, row.expense]),
        ['', '', 'TOTAL', '', data.totals.collected + data.totals.otherIncome, data.totals.expenses], ['', '', `SOLDE : ${data.totals.balance.toLocaleString('fr-FR')} F CFA`, '', null, null]]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /**
   * Directory of the parents of pupils enrolled for the year (main parent and guardians), for the
   * association's board: name, relation, phone numbers and children with their class. Nothing else
   * (no address, no school fees).
   */
  async directory(academicYearId?: string) {
    const year = await this.year(academicYearId);
    const [years, students] = await Promise.all([
      this.prisma.academicYear.findMany({ orderBy: { startDate: 'desc' }, select: { id: true, name: true, isCurrent: true } }),
      this.prisma.student.findMany({
        where: { status: 'ACTIVE', departure: { is: null }, enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' } } },
        select: { id: true, firstName: true, lastName: true,
          enrollments: { where: { academicYearId: year.id, status: 'REGISTERED' }, take: 1, select: { classroom: { select: { name: true, level: true } } } },
          parent: { select: { id: true, firstName: true, lastName: true, phone: true, whatsappPhone: true, relation: true } },
          guardians: { select: { relation: true, parent: { select: { id: true, firstName: true, lastName: true, phone: true, whatsappPhone: true, relation: true } } } } },
      }),
    ]);
    type Entry = { id: string; name: string; relation: string; phone: string; whatsappPhone: string | null; children: { id: string; name: string; classroom: string; relation: string }[] };
    const parents = new Map<string, Entry>();
    const add = (parent: { id: string; firstName: string; lastName: string; phone: string; whatsappPhone: string | null; relation: string | null }, child: typeof students[number], relation: string) => {
      const entry = parents.get(parent.id) || { id: parent.id, name: `${parent.firstName} ${parent.lastName}`.trim(), relation: parent.relation || 'Parent', phone: parent.phone,
        whatsappPhone: parent.whatsappPhone && parent.whatsappPhone !== parent.phone ? parent.whatsappPhone : null, children: [] };
      if (!entry.children.some(row => row.id === child.id)) entry.children.push({ id: child.id, name: `${child.firstName} ${child.lastName}`, classroom: child.enrollments[0]?.classroom.name || '', relation });
      parents.set(parent.id, entry);
    };
    for (const student of students) {
      if (student.parent) add(student.parent, student, student.parent.relation || 'Parent');
      for (const guardian of student.guardians) add(guardian.parent, student, guardian.relation || guardian.parent.relation || 'Tuteur');
    }
    const list = [...parents.values()].map(row => ({ ...row, children: row.children.sort((a, b) => a.classroom.localeCompare(b.classroom, 'fr') || a.name.localeCompare(b.name, 'fr')) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const classrooms = [...new Set(students.map(student => student.enrollments[0]?.classroom.name).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'fr'));
    return { year: { id: year.id, name: year.name }, years, classrooms, parents: list, totals: { parents: list.length, pupils: students.length } };
  }

  async directoryWorkbook(academicYearId?: string) {
    const data = await this.directory(academicYearId);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Institut Oumouna Khadija'; wb.title = 'Parents d’élèves'; wb.created = new Date();
    const logo = schoolLogo(wb);
    const sheet = wb.addWorksheet('Parents d’élèves', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    banner(sheet, 6, `PARENTS D’ÉLÈVES — ${data.year.name}`, `${data.totals.parents} parents et tuteurs · ${data.totals.pupils} élèves inscrits`, logo);
    const columns = [{ label: 'Parent / tuteur', width: 28 }, { label: 'Lien', width: 12 }, { label: 'Téléphone', width: 16 }, { label: 'WhatsApp', width: 16 }, { label: 'Enfant', width: 28 }, { label: 'Classe', width: 14 }];
    sheet.columns = columns.map(column => ({ width: column.width }));
    const border = { style: 'thin' as const, color: { argb: 'FFDCE8E1' } };
    const header = sheet.getRow(6);
    columns.forEach((column, index) => {
      const cell = header.getCell(index + 1);
      cell.value = column.label; cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } }; cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });
    header.height = 24;
    const rows = data.parents.flatMap(parent => parent.children.map(child => [parent.name, child.relation, parent.phone, parent.whatsappPhone || '', child.name, child.classroom]));
    rows.forEach((values, rowIndex) => {
      const row = sheet.getRow(7 + rowIndex);
      values.forEach((value, index) => {
        const cell = row.getCell(index + 1);
        cell.value = value; cell.font = { name: 'Calibri', size: 11 }; cell.border = { top: border, bottom: border, left: border, right: border };
        cell.alignment = { vertical: 'middle', wrapText: true };
        if (rowIndex % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F8F5' } };
      });
    });
    if (rows.length) sheet.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + rows.length, column: columns.length } };
    sheet.pageSetup = { ...sheet.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '6:6' };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /**
   * One-off correction: November 2026 is not a contribution month. Contributions recorded for it
   * (after the first correction) go to the first month from December 2026 that the same child, or
   * the same parent's fund, has not fully paid. Runs once, recorded in the audit log.
   */
  async moveNovemberOut() {
    const key = 'ape.migration.2026-11-out';
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      if (await tx.appSetting.findUnique({ where: { key } })) return null;
      const november = await tx.apeContribution.findMany({ where: { month: '2026-11' }, orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }] });
      const years = new Map((await tx.academicYear.findMany({ where: { id: { in: [...new Set(november.map(row => row.academicYearId))] } } })).map(year => [year.id, year]));
      const fees = new Map<string, number>();
      const feeOf = async (yearId: string, fund: boolean) => {
        const settingKey = fund ? fundKey(yearId) : feeKey(yearId);
        if (!fees.has(settingKey)) fees.set(settingKey, await this.setting(settingKey, fund ? DEFAULT_FUND_FEE : DEFAULT_CHILD_FEE));
        return fees.get(settingKey)!;
      };
      const paid = new Map<string, number>(); // "year|line|month" → amount already paid
      const loaded = new Set<string>();
      let moved = 0;
      for (const row of november) {
        const year = years.get(row.academicYearId);
        const months = year ? monthsBetween(APE_MONTHLY_SINCE, monthOfDate(year.endDate)) : [];
        let target = months[0] || APE_MONTHLY_SINCE;
        if (!row.cancelledAt && year) {
          const line = row.studentId || `fund:${row.parentId}`;
          if (!loaded.has(`${year.id}|${line}`)) {
            loaded.add(`${year.id}|${line}`);
            const others = await tx.apeContribution.findMany({ where: { academicYearId: year.id, cancelledAt: null, month: { not: '2026-11' },
              ...(row.studentId ? { studentId: row.studentId } : { parentId: row.parentId, studentId: null }) }, select: { month: true, amount: true } });
            for (const other of others) if (other.month) paid.set(`${year.id}|${line}|${other.month}`, (paid.get(`${year.id}|${line}|${other.month}`) || 0) + other.amount);
          }
          const fee = await feeOf(year.id, !row.studentId);
          target = months.find(month => (paid.get(`${year.id}|${line}|${month}`) || 0) < fee) || target;
          paid.set(`${year.id}|${line}|${target}`, (paid.get(`${year.id}|${line}|${target}`) || 0) + row.amount);
        }
        await tx.apeContribution.update({ where: { id: row.id }, data: { month: target } });
        moved++;
      }
      await tx.appSetting.create({ data: { key, value: String(moved), updatedByName: 'Correction automatique' } });
      await tx.businessAudit.create({ data: { action: 'APE_CONTRIBUTIONS_MOVED_TO_DECEMBER', entityId: key, actorId: 'system', actorName: 'Correction automatique', actorRole: 'SYSTEME',
        details: JSON.stringify({ from: 'novembre 2026 (mois retiré)', to: 'premier mois impayé à partir de décembre 2026', contributions: moved }) } });
      return moved;
    });
  }

  private audit(action: string, entityId: string, author: { id: string; name: string; role: string }, details: unknown) {
    return this.prisma.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }
}
