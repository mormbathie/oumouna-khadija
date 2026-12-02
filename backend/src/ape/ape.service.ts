import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { banner, schoolLogo } from '../data-transfer/export-design';
import { PAYMENT_METHODS } from '../cashbook/cashbook.service';

// Parents' association (APE). Its money is kept apart from the school's: contributions and
// movements live in their own tables and never appear in invoices, cash closings or school stats.
// A family is a parent record with at least one active child enrolled for the school year;
// the contribution is due once per family and per year (amount set by the association).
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

  private async fee(academicYearId: string) {
    const row = await this.prisma.appSetting.findUnique({ where: { key: feeKey(academicYearId) } });
    const value = Number(row?.value);
    return Number.isInteger(value) && value >= 0 ? value : 0;
  }

  /** Families of the year with what they paid, plus the association's cash for the year. */
  async summary(academicYearId?: string) {
    const year = await this.year(academicYearId);
    const [amount, years, parents, contributions, entries] = await Promise.all([
      this.fee(year.id),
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
    const paidBy = new Map<string, number>();
    for (const row of active) if (row.parentId) paidBy.set(row.parentId, (paidBy.get(row.parentId) || 0) + row.amount);
    const families = parents.map(parent => {
      const paid = paidBy.get(parent.id) || 0;
      const status = amount > 0 && paid >= amount ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
      return {
        parentId: parent.id, name: `${parent.firstName} ${parent.lastName}`.trim(), phone: parent.whatsappPhone || parent.phone,
        children: parent.students.map(student => ({ id: student.id, name: `${student.firstName} ${student.lastName}`, classroom: student.enrollments[0]?.classroom.name || '' })),
        paid, remaining: Math.max(0, amount - paid), status,
        contributions: contributions.filter(row => row.parentId === parent.id),
      };
    });
    const collected = active.reduce((sum, row) => sum + row.amount, 0);
    const liveEntries = entries.filter(entry => !entry.cancelledAt);
    const otherIncome = liveEntries.filter(entry => entry.direction === 'IN').reduce((sum, entry) => sum + entry.amount, 0);
    const expenses = liveEntries.filter(entry => entry.direction === 'OUT').reduce((sum, entry) => sum + entry.amount, 0);
    return {
      year: { id: year.id, name: year.name }, years, amount, families, contributions, entries,
      totals: {
        families: families.length, paid: families.filter(f => f.status === 'PAID').length, partial: families.filter(f => f.status === 'PARTIAL').length, unpaid: families.filter(f => f.status === 'UNPAID').length,
        expected: amount * families.length, collected, otherIncome, expenses, balance: collected + otherIncome - expenses,
      },
    };
  }

  async setAmount(body: { academicYearId?: string; amount?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const year = await this.year(body.academicYearId);
    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount < 0 || amount > 10_000_000) throw new BadRequestException('Montant de cotisation invalide.');
    await this.prisma.appSetting.upsert({ where: { key: feeKey(year.id) }, create: { key: feeKey(year.id), value: String(amount), updatedByName: author.name }, update: { value: String(amount), updatedByName: author.name } });
    await this.audit('APE_CONTRIBUTION_AMOUNT_SET', year.id, author, { year: year.name, amount });
    return this.summary(year.id);
  }

  async createContribution(body: { parentId?: string; academicYearId?: string; amount?: unknown; paidOn?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const year = await this.year(body.academicYearId);
    const amount = amountOf(body.amount), paidOn = dayOf(body.paidOn), paymentMethod = methodOf(body.paymentMethod);
    const note = clean(body.note, 300, 'La note');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`APE:${year.id}:${body.parentId}`}))`;
      const parent = await tx.parent.findFirst({ where: { id: String(body.parentId || ''), students: { some: { status: 'ACTIVE', enrollments: { some: { academicYearId: year.id, status: 'REGISTERED' } } } } } });
      if (!parent) throw new BadRequestException('Famille introuvable pour cette année scolaire.');
      const due = await this.fee(year.id);
      const paid = (await tx.apeContribution.aggregate({ where: { parentId: parent.id, academicYearId: year.id, cancelledAt: null }, _sum: { amount: true } }))._sum.amount || 0;
      if (due > 0 && paid + amount > due) throw new BadRequestException(`Montant trop élevé : il reste ${Math.max(0, due - paid).toLocaleString('fr-FR')} F à payer pour cette famille.`);
      const contribution = await tx.apeContribution.create({ data: {
        number: `APE-${paidOn.getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`, parentId: parent.id, parentName: `${parent.firstName} ${parent.lastName}`.trim(),
        academicYearId: year.id, amount, paidOn, paymentMethod, note, actorId: author.id, actorName: author.name,
      } });
      await tx.businessAudit.create({ data: { action: 'APE_CONTRIBUTION_RECORDED', entityId: contribution.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ number: contribution.number, parent: contribution.parentName, amount, year: year.name }) } });
      return { ...contribution, yearName: year.name, due, paidTotal: paid + amount, remaining: Math.max(0, due - paid - amount) };
    });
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
    banner(families, 7, `COTISATIONS APE — ${data.year.name}`, `${data.totals.families} famille(s) · cotisation ${data.amount.toLocaleString('fr-FR')} F · ${data.totals.paid} à jour, ${data.totals.partial} partielle(s), ${data.totals.unpaid} non payée(s) · encaissé ${data.totals.collected.toLocaleString('fr-FR')} F`, logo);
    table(families, [{ label: 'Famille', width: 26 }, { label: 'Téléphone', width: 16 }, { label: 'Enfants', width: 42 }, { label: 'Payé (F CFA)', width: 14, money: true }, { label: 'Reste (F CFA)', width: 14, money: true }, { label: 'Statut', width: 12 }, { label: 'Reçus', width: 30 }],
      data.families.map(family => [family.name, family.phone, family.children.map(child => `${child.name} (${child.classroom})`).join(', '), family.paid, family.remaining, statusLabel[family.status],
        family.contributions.filter(row => !row.cancelledAt).map(row => `${row.number} (${frDay(row.paidOn)})`).join(', ')]));
    const cash = wb.addWorksheet('Caisse APE', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }] });
    banner(cash, 6, `CAISSE DE L’APE — ${data.year.name}`, `Cotisations ${data.totals.collected.toLocaleString('fr-FR')} F · autres entrées ${data.totals.otherIncome.toLocaleString('fr-FR')} F · dépenses ${data.totals.expenses.toLocaleString('fr-FR')} F · solde ${data.totals.balance.toLocaleString('fr-FR')} F`, logo);
    const movements = [
      ...data.contributions.filter(row => !row.cancelledAt).map(row => ({ date: row.paidOn, number: row.number, label: `Cotisation — ${row.parentName}`, method: row.paymentMethod, income: row.amount, expense: null as number | null })),
      ...data.entries.filter(row => !row.cancelledAt).map(row => ({ date: row.date, number: row.number, label: row.label + (row.note ? ` (${row.note})` : ''), method: row.paymentMethod, income: row.direction === 'IN' ? row.amount : null, expense: row.direction === 'OUT' ? row.amount : null })),
    ].sort((a, b) => a.date.getTime() - b.date.getTime());
    table(cash, [{ label: 'Date', width: 12 }, { label: 'N°', width: 20 }, { label: 'Libellé', width: 40 }, { label: 'Mode', width: 15 }, { label: 'Entrée (F CFA)', width: 15, money: true }, { label: 'Dépense (F CFA)', width: 15, money: true }],
      [...movements.map(row => [frDay(row.date), row.number, row.label, PAYMENT_METHODS[row.method] || row.method, row.income, row.expense]),
        ['', '', 'TOTAL', '', data.totals.collected + data.totals.otherIncome, data.totals.expenses], ['', '', `SOLDE : ${data.totals.balance.toLocaleString('fr-FR')} F CFA`, '', null, null]]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  private audit(action: string, entityId: string, author: { id: string; name: string; role: string }, details: unknown) {
    return this.prisma.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }
}
