import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { parentStudentScope } from '../auth/parent-scope';
import { ActingUser, actorStamp } from '../audit/actor';
import { banner, schoolLogo } from '../data-transfer/export-design';
import { PAYMENT_METHODS } from '../cashbook/cashbook.service';

// Parents' association (APE). Its money is kept apart from the school's: contributions and
// movements live in their own tables and never appear in invoices, cash closings or school stats.
// A family is a parent record with at least one active child enrolled for the school year;
// two contributions are due every year (amounts set by the association):
//  - body lotion and shower gel: per child (1 000 F by default), a row with the child (studentId);
//  - the association's fund: once per parent (1 000 F by default), a row without a child.
export const DEFAULT_CHILD_FEE = 1000;
export const DEFAULT_FUND_FEE = 1000;
const fundKey = (academicYearId: string) => `ape.fund.${academicYearId}`;
const feeKey = (academicYearId: string) => `ape.contribution.${academicYearId}`;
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
export class ApeService {
  constructor(private readonly prisma: PrismaService) {}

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

  /** Body lotion and shower gel, per child. */
  private fee(academicYearId: string) { return this.setting(feeKey(academicYearId), DEFAULT_CHILD_FEE); }

  /** The association's fund, per parent. */
  private fundFee(academicYearId: string) { return this.setting(fundKey(academicYearId), DEFAULT_FUND_FEE); }

  /** Families of the year with what they paid, plus the association's cash for the year. */
  async summary(academicYearId?: string) {
    const year = await this.year(academicYearId);
    const [amount, fundAmount, years, parents, contributions, entries] = await Promise.all([
      this.fee(year.id),
      this.fundFee(year.id),
      this.prisma.academicYear.findMany({ orderBy: { startDate: 'desc' }, select: { id: true, name: true, isCurrent: true } }),
      this.prisma.parent.findMany({
        where: { students: { some: { status: 'ACTIVE', departure: { is: null }, enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' } } } } },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        select: { id: true, firstName: true, lastName: true, phone: true, whatsappPhone: true,
          students: { where: { status: 'ACTIVE', departure: { is: null }, enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' } } },
            select: { id: true, firstName: true, lastName: true, enrollments: { where: { academicYearId: year.id }, select: { classroom: { select: { name: true } } } } } } },
      }),
      this.prisma.apeContribution.findMany({ where: { academicYearId: year.id }, orderBy: { paidOn: 'desc' } }),
      this.prisma.apeEntry.findMany({ where: { date: { gte: year.startDate, lte: new Date(year.endDate.getTime() + 24 * 3600 * 1000 - 1) } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    ]);
    const active = contributions.filter(row => !row.cancelledAt);
    const paidByChild = new Map<string, number>();
    const fundByParent = new Map<string, number>();
    for (const row of active) {
      if (row.studentId) paidByChild.set(row.studentId, (paidByChild.get(row.studentId) || 0) + row.amount);
      else if (row.parentId) fundByParent.set(row.parentId, (fundByParent.get(row.parentId) || 0) + row.amount);
    }
    const families = parents.map(parent => {
      const children = parent.students.map(student => {
        const paid = paidByChild.get(student.id) || 0;
        return { id: student.id, name: `${student.firstName} ${student.lastName}`, classroom: student.enrollments[0]?.classroom.name || '',
          paid, remaining: Math.max(0, amount - paid), status: paid >= amount ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID' };
      });
      const fundPaid = fundByParent.get(parent.id) || 0;
      const fund = { paid: fundPaid, remaining: Math.max(0, fundAmount - fundPaid), status: fundPaid >= fundAmount ? 'PAID' : fundPaid > 0 ? 'PARTIAL' : 'UNPAID' };
      const due = amount * children.length + fundAmount, paid = children.reduce((sum, child) => sum + child.paid, 0) + fundPaid;
      const status = fund.status === 'PAID' && children.every(child => child.status === 'PAID') ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
      return {
        parentId: parent.id, name: `${parent.firstName} ${parent.lastName}`.trim(), phone: parent.whatsappPhone || parent.phone,
        children, fund, due, paid, remaining: Math.max(0, due - paid), status,
        contributions: contributions.filter(row => row.parentId === parent.id),
      };
    });
    const pupils = families.flatMap(family => family.children);
    const collected = active.reduce((sum, row) => sum + row.amount, 0);
    const hygieneCollected = active.filter(row => row.studentId).reduce((sum, row) => sum + row.amount, 0);
    const liveEntries = entries.filter(entry => !entry.cancelledAt);
    const otherIncome = liveEntries.filter(entry => entry.direction === 'IN').reduce((sum, entry) => sum + entry.amount, 0);
    const expenses = liveEntries.filter(entry => entry.direction === 'OUT').reduce((sum, entry) => sum + entry.amount, 0);
    return {
      year: { id: year.id, name: year.name }, years, amount, fundAmount, families, contributions, entries,
      totals: {
        families: families.length, paid: families.filter(f => f.status === 'PAID').length, partial: families.filter(f => f.status === 'PARTIAL').length, unpaid: families.filter(f => f.status === 'UNPAID').length,
        pupils: pupils.length, pupilsPaid: pupils.filter(child => child.status === 'PAID').length,
        familiesFundPaid: families.filter(f => f.fund.status === 'PAID').length,
        hygieneExpected: amount * pupils.length, hygieneCollected, fundExpected: fundAmount * families.length, fundCollected: collected - hygieneCollected,
        expected: amount * pupils.length + fundAmount * families.length, collected, otherIncome, expenses, balance: collected + otherIncome - expenses,
      },
    };
  }

  /** Sets the yearly amounts: per child (body lotion, shower gel) and/or per parent (association's fund). */
  async setAmount(body: { academicYearId?: string; amount?: unknown; fundAmount?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const year = await this.year(body.academicYearId);
    const changes: [string, number][] = [];
    for (const [field, key, label] of [['amount', feeKey(year.id), 'par élève'], ['fundAmount', fundKey(year.id), 'par parent']] as const) {
      if (body[field] === undefined || body[field] === null || body[field] === '') continue;
      const value = Number(body[field]);
      if (!Number.isInteger(value) || value <= 0 || value > 10_000_000) throw new BadRequestException(`Montant de cotisation ${label} invalide.`);
      changes.push([key, value]);
    }
    if (!changes.length) throw new BadRequestException('Indiquez un montant.');
    for (const [key, value] of changes) {
      await this.prisma.appSetting.upsert({ where: { key }, create: { key, value: String(value), updatedByName: author.name }, update: { value: String(value), updatedByName: author.name } });
    }
    await this.audit('APE_CONTRIBUTION_AMOUNT_SET', year.id, author, { year: year.name, ...Object.fromEntries(changes) });
    return this.summary(year.id);
  }

  /** Records the contribution of the chosen children of one family (the full amount still due for each). */
  async createContribution(body: { parentId?: string; studentIds?: unknown; includeFund?: unknown; academicYearId?: string; paidOn?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const year = await this.year(body.academicYearId);
    const paidOn = dayOf(body.paidOn), paymentMethod = methodOf(body.paymentMethod);
    const note = clean(body.note, 300, 'La note');
    const studentIds = Array.isArray(body.studentIds) ? [...new Set(body.studentIds.map(String))] : [];
    const includeFund = body.includeFund === true;
    if ((!studentIds.length && !includeFund) || studentIds.length > 30) throw new BadRequestException('Choisissez la cotisation de la caisse et/ou le ou les enfants concernés.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`APE:${year.id}:${body.parentId}`}))`;
      const enrolled = { status: 'ACTIVE' as const, departure: { is: null }, enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' as const } } };
      const parent = await tx.parent.findFirst({ where: { id: String(body.parentId || ''), students: { some: enrolled } },
        include: { students: { where: { id: { in: studentIds }, ...enrolled }, select: { id: true, firstName: true, lastName: true } } } });
      if (!parent) throw new BadRequestException('Famille introuvable pour cette année scolaire.');
      if (parent.students.length !== studentIds.length) throw new BadRequestException('Un des enfants choisis n’est pas un élève inscrit de cette famille.');
      const [fee, fundFee] = await Promise.all([this.fee(year.id), this.fundFee(year.id)]);
      let fundDue = 0;
      if (includeFund) {
        const fundPaid = (await tx.apeContribution.aggregate({ where: { academicYearId: year.id, parentId: parent.id, studentId: null, cancelledAt: null }, _sum: { amount: true } }))._sum.amount || 0;
        fundDue = Math.max(0, fundFee - fundPaid);
        if (!fundDue) throw new BadRequestException('La cotisation de la caisse de l’APE est déjà payée pour ce parent.');
      }
      const paid = await tx.apeContribution.groupBy({ by: ['studentId'], where: { academicYearId: year.id, studentId: { in: studentIds }, cancelledAt: null }, _sum: { amount: true } });
      const paidOf = new Map(paid.map(row => [row.studentId, row._sum.amount || 0]));
      const children = parent.students.map(student => ({ ...student, due: Math.max(0, fee - (paidOf.get(student.id) || 0)) }));
      const settled = children.filter(child => child.due <= 0);
      if (settled.length) throw new BadRequestException(`Cotisation déjà payée pour : ${settled.map(child => `${child.firstName} ${child.lastName}`).join(', ')}.`);
      const base = `APE-${paidOn.getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
      const parentName = `${parent.firstName} ${parent.lastName}`.trim();
      const rows: Awaited<ReturnType<typeof tx.apeContribution.create>>[] = [];
      const lines = children.length + (fundDue ? 1 : 0);
      if (fundDue) {
        rows.push(await tx.apeContribution.create({ data: {
          number: lines > 1 ? `${base}-1` : base, parentId: parent.id, parentName, academicYearId: year.id,
          amount: fundDue, paidOn, paymentMethod, note, actorId: author.id, actorName: author.name,
        } }));
      }
      for (const child of children) {
        rows.push(await tx.apeContribution.create({ data: {
          number: lines > 1 ? `${base}-${rows.length + 1}` : base, parentId: parent.id, parentName,
          studentId: child.id, studentName: `${child.firstName} ${child.lastName}`, academicYearId: year.id,
          amount: child.due, paidOn, paymentMethod, note, actorId: author.id, actorName: author.name,
        } }));
      }
      const total = rows.reduce((sum, row) => sum + row.amount, 0);
      await tx.businessAudit.create({ data: { action: 'APE_CONTRIBUTION_RECORDED', entityId: rows[0].id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ number: base, parent: parentName, fund: fundDue, children: rows.filter(row => row.studentId).map(row => row.studentName), amount: total, year: year.name }) } });
      return { number: base, parentName, paidOn, paymentMethod, note, actorName: author.name, yearName: year.name, amount: total, rows };
    });
  }

  /** A parent's view: the contribution of each of his children this year, read only. */
  async forParent(requester: any) {
    const year = await this.year();
    const scope = await parentStudentScope(this.prisma, requester);
    const [fee, fundFee, students] = await Promise.all([
      this.fee(year.id),
      this.fundFee(year.id),
      this.prisma.student.findMany({ where: { AND: [scope, { status: 'ACTIVE', enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' } } }] },
        select: { id: true, firstName: true, lastName: true, parentId: true }, orderBy: { firstName: 'asc' } }),
    ]);
    const account = requester?.userId ? await this.prisma.user.findUnique({ where: { keycloakId: String(requester.userId) }, select: { parentId: true } }) : null;
    const parentId = account?.parentId || students.find(student => student.parentId)?.parentId || null;
    const fundRows = parentId ? await this.prisma.apeContribution.findMany({ where: { academicYearId: year.id, parentId, studentId: null, cancelledAt: null }, orderBy: { paidOn: 'desc' },
      select: { id: true, number: true, amount: true, paidOn: true, paymentMethod: true, actorName: true } }) : [];
    const fundPaid = fundRows.reduce((sum, row) => sum + row.amount, 0);
    const fund = { amount: fundFee, paid: fundPaid, remaining: Math.max(0, fundFee - fundPaid), status: fundPaid >= fundFee ? 'PAID' : fundPaid > 0 ? 'PARTIAL' : 'UNPAID', receipts: fundRows };
    const rows = await this.prisma.apeContribution.findMany({ where: { academicYearId: year.id, studentId: { in: students.map(student => student.id) }, cancelledAt: null }, orderBy: { paidOn: 'desc' },
      select: { id: true, number: true, studentId: true, amount: true, paidOn: true, paymentMethod: true, actorName: true } });
    const children = students.map(student => {
      const receipts = rows.filter(row => row.studentId === student.id);
      const paid = receipts.reduce((sum, row) => sum + row.amount, 0);
      return { id: student.id, name: `${student.firstName} ${student.lastName}`, paid, remaining: Math.max(0, fee - paid), status: paid >= fee ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID', receipts };
    });
    return { year: { id: year.id, name: year.name }, amount: fee, fund, children, due: fee * children.length + fundFee, paid: children.reduce((sum, child) => sum + child.paid, 0) + fundPaid };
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
    const statusLabel: Record<string, string> = { PAID: 'À jour', PARTIAL: 'Partiel', UNPAID: 'Non payé' };
    const families = wb.addWorksheet('Cotisations', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    banner(families, 7, `COTISATIONS APE — ${data.year.name}`, `Lait de corps et gel douche : ${data.amount.toLocaleString('fr-FR')} F par élève (${data.totals.pupilsPaid}/${data.totals.pupils}) · caisse APE : ${data.fundAmount.toLocaleString('fr-FR')} F par parent (${data.totals.familiesFundPaid}/${data.totals.families}) · encaissé ${data.totals.collected.toLocaleString('fr-FR')} F sur ${data.totals.expected.toLocaleString('fr-FR')} F`, logo);
    const receiptsOf = (family: any, studentId: string | null) => family.contributions.filter((row: any) => !row.cancelledAt && row.studentId === studentId).map((row: any) => `${row.number} (${frDay(row.paidOn)})`).join(', ');
    table(families, [{ label: 'Parent', width: 26 }, { label: 'Téléphone', width: 16 }, { label: 'Cotisation', width: 30 }, { label: 'Classe', width: 14 }, { label: 'Payé (F CFA)', width: 14, money: true }, { label: 'Reste (F CFA)', width: 14, money: true }, { label: 'Statut', width: 12 }, { label: 'Reçu', width: 24 }],
      data.families.flatMap(family => [
        [family.name, family.phone, 'Caisse de l’APE (par parent)', '', family.fund.paid, family.fund.remaining, statusLabel[family.fund.status], receiptsOf(family, null)],
        ...family.children.map(child => [family.name, family.phone, `Lait de corps et gel douche — ${child.name}`, child.classroom, child.paid, child.remaining, statusLabel[child.status], receiptsOf(family, child.id)]),
      ]));
    const cash = wb.addWorksheet('Caisse APE', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    banner(cash, 6, `CAISSE DE L’APE — ${data.year.name}`, `Cotisations ${data.totals.collected.toLocaleString('fr-FR')} F · autres entrées ${data.totals.otherIncome.toLocaleString('fr-FR')} F · dépenses ${data.totals.expenses.toLocaleString('fr-FR')} F · solde ${data.totals.balance.toLocaleString('fr-FR')} F`, logo);
    const movements = [
      ...data.contributions.filter(row => !row.cancelledAt).map(row => ({ date: row.paidOn, number: row.number, label: row.studentName ? `Lait de corps et gel douche — ${row.studentName} (${row.parentName})` : `Caisse de l’APE — ${row.parentName}`, method: row.paymentMethod, income: row.amount, expense: null as number | null })),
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

  private audit(action: string, entityId: string, author: { id: string; name: string; role: string }, details: unknown) {
    return this.prisma.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }
}
