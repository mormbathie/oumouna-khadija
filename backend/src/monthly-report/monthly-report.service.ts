import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { banner, schoolLogo } from '../data-transfer/export-design';
import { DEFAULT_EXPENSE_FUND, DEFAULT_INCOME_FUND, FUNDS, checkMonth, fundLabel, invoiceFund, monthEnd, monthName, monthOf, monthStart, monthsBetween, salaryDue, timing } from './funds';

type ClassRow = { classroomId: string | null; name: string; level: string | null; tuition: number; other: number; late: number; advance: number; total: number; expected: { count: number; amount: number; paidCount: number; balance: number } };
type FundRow = { key: string; label: string; families: number; cashbookIncome: number; income: number; salariesDue: number; salariesPaid: number; salaries: number; expenses: number; charges: number; net: number };
const LEVELS = ['TPS', 'PS', 'MS', 'GS', 'TAHFIZ', 'CI', 'CP', 'CE1', 'CE2', 'CM1', 'CM2'];
const levelOrder = (level: string | null) => { const index = LEVELS.indexOf(String(level || '').toUpperCase()); return index < 0 ? LEVELS.length : index; };
const TYPE_LABELS: Record<string, string> = { TUITION: 'Mensualités', REGISTRATION: 'Inscriptions', CANTEEN: 'Cantine', UNIFORM: 'Uniformes', TRANSPORT: 'Transport', OTHER: 'Autres factures' };

/**
 * The director's monthly report ("BILAN DU MOIS"), as kept in Excel, computed from what the application already
 * records: the money received from families this month per class and per pot, the cash book's other income and
 * expenses, the month's salaries (what is due counts even if not yet paid), the remainder of each pot, and the
 * school year's running total. A month can be closed: its figures are kept as they were.
 */
@Injectable()
export class MonthlyReportService {
  constructor(private readonly prisma: PrismaService) {}

  private async yearFor(month: string, academicYearId?: string) {
    if (academicYearId) {
      const year = await this.prisma.academicYear.findUnique({ where: { id: String(academicYearId) } });
      if (!year) throw new NotFoundException('Année scolaire introuvable.');
      return year;
    }
    return await this.prisma.academicYear.findFirst({ where: { startDate: { lte: monthEnd(month) }, endDate: { gte: monthStart(month) } }, orderBy: { isCurrent: 'desc' } })
      || await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
  }

  async report(monthInput: unknown, academicYearId?: string) {
    const month = checkMonth(monthInput);
    const year = await this.yearFor(month, academicYearId);
    const report = await this.compute(month, year?.id || null);
    const firstMonth = year ? monthOf(year.startDate) : month;
    const history: { month: string; label: string; income: number; charges: number; net: number }[] = [];
    for (const item of monthsBetween(firstMonth, month).filter(item => item < month)) {
      const past = await this.compute(item, year?.id || null);
      history.push({ month: item, label: monthName(item), income: past.totals.income, charges: past.totals.charges, net: past.totals.net });
    }
    const carried = history.reduce((sum, item) => sum + item.net, 0);
    const closing = await this.prisma.monthlyReportClosing.findUnique({ where: { month } });
    let closed: any = null;
    if (closing) {
      const snapshot = JSON.parse(closing.snapshot || '{}');
      closed = { closedAt: closing.createdAt, actorName: closing.actorName, note: closing.note, totals: snapshot.totals, changed: JSON.stringify(snapshot.totals) !== JSON.stringify(report.totals) };
    }
    return { ...report, academicYear: year ? { id: year.id, name: year.name } : null, history, cumulative: { previousMonths: history.length, carried, balance: carried + report.totals.net }, closing: closed };
  }

  /** The figures of one month (no history): used for the report, each past month of the running total and the closing. */
  private async compute(month: string, academicYearId: string | null) {
    const start = monthStart(month), end = monthEnd(month);
    const invoiceScope = academicYearId ? { academicYearId } : {};
    const invoiceSelect = { select: { id: true, type: true, billingMonth: true, academicYearId: true, studentId: true } } as const;
    const [payments, refunds, expectedInvoices] = await Promise.all([
      this.prisma.payment.findMany({ where: { cancelledAt: null, paymentDate: { gte: start, lte: end }, invoice: invoiceScope }, select: { amount: true, invoice: invoiceSelect } }),
      this.prisma.refund.findMany({ where: { refundedOn: { gte: start, lte: end }, payment: { invoice: invoiceScope } }, select: { amount: true, payment: { select: { invoice: invoiceSelect } } } }),
      this.prisma.invoice.findMany({ where: { type: 'TUITION', billingMonth: month, cancelledAt: null, ...invoiceScope }, select: { studentId: true, academicYearId: true, amount: true, balance: true } }),
    ]);
    const yearIds = [...new Set([...payments.map(p => p.invoice.academicYearId), ...refunds.map(r => r.payment.invoice.academicYearId), ...(academicYearId ? [academicYearId] : [])])];
    const studentIds = [...new Set([...payments.map(p => p.invoice.studentId), ...refunds.map(r => r.payment.invoice.studentId), ...expectedInvoices.map(i => i.studentId)])];
    const [classrooms, enrollments] = await Promise.all([
      this.prisma.classroom.findMany({ where: { academicYearId: { in: yearIds } }, select: { id: true, name: true, level: true, academicYearId: true } }),
      this.prisma.enrollment.findMany({ where: { academicYearId: { in: yearIds }, studentId: { in: studentIds } }, select: { studentId: true, academicYearId: true, classroomId: true } }),
    ]);
    const classes = new Map(classrooms.map(room => [room.id, room]));
    const classOf = new Map(enrollments.map(row => [`${row.studentId}:${row.academicYearId}`, row.classroomId]));

    const classRows = new Map<string, ClassRow>();
    const classRow = (classroomId: string | null) => {
      const key = classroomId || 'NONE';
      if (!classRows.has(key)) {
        const room = classroomId ? classes.get(classroomId) : null;
        classRows.set(key, { classroomId, name: room?.name || 'Sans classe', level: room?.level || null, tuition: 0, other: 0, late: 0, advance: 0, total: 0, expected: { count: 0, amount: 0, paidCount: 0, balance: 0 } });
      }
      return classRows.get(key)!;
    };
    if (academicYearId) for (const room of classrooms) if (room.academicYearId === academicYearId) classRow(room.id);
    const funds = new Map<string, FundRow>(FUNDS.map(fund => [fund.key, { key: fund.key, label: fund.label, families: 0, cashbookIncome: 0, income: 0, salariesDue: 0, salariesPaid: 0, salaries: 0, expenses: 0, charges: 0, net: 0 }]));
    const sources = new Map<string, { fundKey: string; label: string; amount: number }>();
    const addSource = (fundKey: string, label: string, amount: number) => {
      const key = `${fundKey}:${label}`;
      const row = sources.get(key) || { fundKey, label, amount: 0 };
      row.amount += amount; sources.set(key, row);
    };
    const timingTotals = { late: 0, advance: 0 };

    // Money received this month counts this month (cash basis): a late payment or an advance is shown apart.
    const book = (invoice: { type: string; billingMonth: string | null; academicYearId: string; studentId: string }, amount: number) => {
      const row = classRow(classOf.get(`${invoice.studentId}:${invoice.academicYearId}`) || null);
      const fundKey = invoiceFund(invoice.type);
      row.total += amount;
      if (invoice.type === 'TUITION') {
        row.tuition += amount;
        const when = timing(invoice.billingMonth, month);
        if (when === 'LATE') { row.late += amount; timingTotals.late += amount; }
        if (when === 'ADVANCE') { row.advance += amount; timingTotals.advance += amount; }
      } else row.other += amount;
      funds.get(fundKey)!.families += amount;
      addSource(fundKey, TYPE_LABELS[invoice.type] || 'Autres factures', amount);
    };
    for (const payment of payments) book(payment.invoice, payment.amount);
    for (const refund of refunds) book(refund.payment.invoice, -refund.amount);
    for (const invoice of expectedInvoices) {
      const row = classRow(classOf.get(`${invoice.studentId}:${invoice.academicYearId}`) || null);
      row.expected.count++; row.expected.amount += invoice.amount; row.expected.balance += Math.max(0, invoice.balance);
      if (invoice.balance <= 0) row.expected.paidCount++;
    }

    // Cash book: other income and expenses of the month. Salary lines are counted by salary month, below.
    const entries = await this.prisma.cashbookEntry.findMany({ where: { cancelledAt: null, date: { gte: start, lte: end } }, include: { category: { select: { name: true, fundKey: true } } } });
    const salaryEntryIds = new Set((await this.prisma.salaryPayment.findMany({ where: { cashbookEntryId: { in: entries.map(entry => entry.id) } }, select: { cashbookEntryId: true } })).map(row => row.cashbookEntryId));
    const expenseLines = new Map<string, { fundKey: string; fundLabel: string; category: string; amount: number; count: number }>();
    for (const entry of entries) {
      if (salaryEntryIds.has(entry.id)) continue;
      const fallback = entry.direction === 'IN' ? DEFAULT_INCOME_FUND : DEFAULT_EXPENSE_FUND;
      const fund = funds.get(entry.fundKey || entry.category.fundKey || fallback) || funds.get(fallback)!;
      if (entry.direction === 'IN') { fund.cashbookIncome += entry.amount; addSource(fund.key, entry.category.name, entry.amount); continue; }
      fund.expenses += entry.amount;
      const key = `${fund.key}:${entry.category.name}`;
      const line = expenseLines.get(key) || { fundKey: fund.key, fundLabel: fund.label, category: entry.category.name, amount: 0, count: 0 };
      line.amount += entry.amount; line.count++; expenseLines.set(key, line);
    }

    // Salaries of the month: what is due counts even if part of it is not paid yet.
    const [employees, salaryPayments] = await Promise.all([
      this.prisma.employee.findMany({ include: { rates: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
      this.prisma.salaryPayment.findMany({ where: { month, cancelledAt: null } }),
    ]);
    const salaries = employees.map(employee => {
      const due = salaryDue(employee, month);
      const paid = salaryPayments.filter(payment => payment.employeeId === employee.id).reduce((sum, payment) => sum + payment.amount, 0);
      return { employeeId: employee.id, name: `${employee.firstName} ${employee.lastName}`.trim(), job: employee.job, fundKey: employee.fundKey, fundLabel: fundLabel(employee.fundKey), due, paid, charge: Math.max(due, paid) };
    }).filter(row => row.due || row.paid);
    for (const row of salaries) {
      const fund = funds.get(row.fundKey) || funds.get(DEFAULT_EXPENSE_FUND)!;
      fund.salariesDue += row.due; fund.salariesPaid += row.paid; fund.salaries += row.charge;
    }

    for (const fund of funds.values()) {
      fund.income = fund.families + fund.cashbookIncome;
      fund.charges = fund.salaries + fund.expenses;
      fund.net = fund.income - fund.charges;
    }
    const fundRows = [...funds.values()];
    const sum = (key: keyof FundRow) => fundRows.reduce((total, fund) => total + (fund[key] as number), 0);
    const classList = [...classRows.values()].sort((a, b) => Number(a.classroomId === null) - Number(b.classroomId === null) || levelOrder(a.level) - levelOrder(b.level) || a.name.localeCompare(b.name, 'fr'));
    return {
      month, monthLabel: monthName(month),
      classes: classList,
      classTotals: classList.reduce((total, row) => ({ tuition: total.tuition + row.tuition, other: total.other + row.other, late: total.late + row.late, advance: total.advance + row.advance, total: total.total + row.total, expected: total.expected + row.expected.amount, balance: total.balance + row.expected.balance }), { tuition: 0, other: 0, late: 0, advance: 0, total: 0, expected: 0, balance: 0 }),
      funds: fundRows,
      sources: [...sources.values()].filter(row => row.amount).sort((a, b) => FUNDS.findIndex(f => f.key === a.fundKey) - FUNDS.findIndex(f => f.key === b.fundKey) || b.amount - a.amount),
      salaries,
      expenses: [...expenseLines.values()].sort((a, b) => b.amount - a.amount),
      timing: timingTotals,
      totals: { income: sum('income'), families: sum('families'), cashbookIncome: sum('cashbookIncome'), salariesDue: sum('salariesDue'), salariesPaid: sum('salariesPaid'), salaries: sum('salaries'), expenses: sum('expenses'), charges: sum('charges'), net: sum('net') },
    };
  }

  /** Closes the month: its figures are kept as they are now. A later correction shows as a difference. */
  async close(monthInput: unknown, note: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const month = checkMonth(monthInput);
    if (month > new Date().toISOString().slice(0, 7)) throw new BadRequestException('Un mois à venir ne se clôture pas.');
    const report = await this.report(month);
    const text = String(note || '').trim().slice(0, 500) || null;
    try {
      return await this.prisma.$transaction(async tx => {
        const closing = await tx.monthlyReportClosing.create({ data: { month, snapshot: JSON.stringify({ ...report, history: undefined, closing: undefined }), note: text, actorId: author.id, actorName: author.name } });
        await tx.businessAudit.create({ data: { action: 'MONTHLY_REPORT_CLOSED', entityId: month, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ month, totals: report.totals, note: text }) } });
        return closing;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ce mois est déjà clôturé.');
      throw error;
    }
  }

  /** Reopens a closed month (administrator, with a reason); the figures it had stay in the audit trail. */
  async reopen(monthInput: unknown, reason: unknown, actor: ActingUser) {
    if (!actor?.roles?.includes('ADMIN')) throw new ForbiddenException('Seul l’administrateur peut rouvrir un mois clôturé.');
    const author = actorStamp(actor);
    const month = checkMonth(monthInput);
    const text = String(reason || '').trim();
    if (text.length < 5) throw new BadRequestException('Indiquez le motif de la réouverture (5 caractères au moins).');
    return this.prisma.$transaction(async tx => {
      const closing = await tx.monthlyReportClosing.findUnique({ where: { month } });
      if (!closing) throw new NotFoundException('Ce mois n’est pas clôturé.');
      await tx.monthlyReportClosing.delete({ where: { month } });
      await tx.businessAudit.create({ data: { action: 'MONTHLY_REPORT_REOPENED', entityId: month, actorId: author.id, actorName: author.name, actorRole: author.role, reason: text, details: JSON.stringify({ month, closedBy: closing.actorName, totals: JSON.parse(closing.snapshot || '{}').totals }) } });
      return { reopened: true };
    });
  }

  /** The report as an Excel book, laid out like the director's: report, salaries, income and expenses. */
  async workbook(monthInput: unknown, academicYearId?: string) {
    const report = await this.report(monthInput, academicYearId);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Institut Oumouna Khadija'; wb.title = `Bilan ${report.monthLabel}`; wb.created = new Date();
    const logo = schoolLogo(wb);
    const header = (sheet: ExcelJS.Worksheet, row: number, labels: string[]) => {
      labels.forEach((label, index) => {
        const cell = sheet.getRow(row).getCell(index + 1);
        cell.value = label; cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } }; cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      });
      sheet.getRow(row).height = 24;
    };
    const put = (sheet: ExcelJS.Worksheet, row: number, values: (string | number | null)[], bold = false) => {
      values.forEach((value, index) => {
        const cell = sheet.getRow(row).getCell(index + 1);
        cell.value = value as any; cell.font = { name: 'Calibri', size: 11, bold };
        if (typeof value === 'number') { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
      });
    };
    const subtitle = `${report.academicYear?.name ? `Année ${report.academicYear.name} · ` : ''}Recettes ${report.totals.income.toLocaleString('fr-FR')} F · Charges ${report.totals.charges.toLocaleString('fr-FR')} F · Restant ${report.totals.net.toLocaleString('fr-FR')} F · Restant cumulé ${report.cumulative.balance.toLocaleString('fr-FR')} F`;

    const main = wb.addWorksheet('Bilan', { views: [{ showGridLines: false }] });
    main.columns = [{ width: 26 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }];
    banner(main, 9, `BILAN DU MOIS · ${report.monthLabel.toUpperCase()}`, subtitle, logo);
    let line = 7;
    put(main, line++, ['Encaissements par classe'], true);
    header(main, line++, ['Classe', 'Mensualités', 'dont retards', 'dont avances', 'Autres', 'Total encaissé', 'Mensualités du mois', 'Élèves à jour', 'Reste à encaisser']);
    for (const row of report.classes) put(main, line++, [row.name, row.tuition, row.late, row.advance, row.other, row.total, row.expected.amount, `${row.expected.paidCount} / ${row.expected.count}`, row.expected.balance]);
    const t = report.classTotals;
    put(main, line++, ['TOTAL', t.tuition, t.late, t.advance, t.other, t.total, t.expected, '', t.balance], true);
    line++;
    put(main, line++, ['Caisses'], true);
    header(main, line++, ['Caisse', 'Familles', 'Autres entrées', 'Recettes', 'Salaires dus', 'Salaires versés', 'Autres dépenses', 'Charges', 'Restant']);
    for (const fund of report.funds) put(main, line++, [fund.label, fund.families, fund.cashbookIncome, fund.income, fund.salariesDue, fund.salariesPaid, fund.expenses, fund.charges, fund.net]);
    const total = report.totals;
    put(main, line++, ['TOTAL', total.families, total.cashbookIncome, total.income, total.salariesDue, total.salariesPaid, total.expenses, total.charges, total.net], true);
    line++;
    put(main, line++, ['Cumul de l’année'], true);
    for (const item of report.history) put(main, line++, [item.label, null, null, item.income, null, null, null, item.charges, item.net]);
    put(main, line++, [report.monthLabel, null, null, total.income, null, null, null, total.charges, total.net]);
    put(main, line++, ['RESTANT CUMULÉ', null, null, null, null, null, null, null, report.cumulative.balance], true);
    if (report.closing) { line++; put(main, line++, [`Mois clôturé par ${report.closing.actorName} le ${new Date(report.closing.closedAt).toLocaleDateString('fr-FR')}${report.closing.changed ? ' — des opérations ont changé depuis la clôture' : ''}`]); }

    const pay = wb.addWorksheet('Salaires', { views: [{ showGridLines: false }] });
    pay.columns = [{ width: 28 }, { width: 20 }, { width: 18 }, { width: 15 }, { width: 15 }, { width: 15 }];
    banner(pay, 6, `SALAIRES · ${report.monthLabel.toUpperCase()}`, `Dus ${total.salariesDue.toLocaleString('fr-FR')} F · Versés ${total.salariesPaid.toLocaleString('fr-FR')} F`, logo);
    header(pay, 7, ['Employé', 'Fonction', 'Caisse', 'Dû', 'Versé', 'Reste']);
    report.salaries.forEach((row, index) => put(pay, 8 + index, [row.name, row.job, row.fundLabel, row.due, row.paid, Math.max(0, row.due - row.paid)]));
    put(pay, 8 + report.salaries.length, ['TOTAL', '', '', total.salariesDue, total.salariesPaid, Math.max(0, total.salariesDue - total.salariesPaid)], true);

    const detail = wb.addWorksheet('Recettes et dépenses', { views: [{ showGridLines: false }] });
    detail.columns = [{ width: 18 }, { width: 34 }, { width: 15 }, { width: 10 }];
    banner(detail, 4, `RECETTES ET DÉPENSES · ${report.monthLabel.toUpperCase()}`, subtitle, logo);
    header(detail, 7, ['Caisse', 'Recette', 'Montant', '']);
    report.sources.forEach((row, index) => put(detail, 8 + index, [fundLabel(row.fundKey), row.label, row.amount]));
    let next = 8 + report.sources.length + 1;
    header(detail, next++, ['Caisse', 'Dépense (catégorie)', 'Montant', 'Nombre']);
    for (const row of report.expenses) put(detail, next++, [row.fundLabel, row.category, row.amount, row.count]);
    return { filename: `bilan-${report.month}.xlsx`, data: Buffer.from(await wb.xlsx.writeBuffer()) };
  }
}
