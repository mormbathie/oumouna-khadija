import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { DEFAULT_CATEGORIES, PAYMENT_METHODS } from '../cashbook/cashbook.service';
import { FUNDS, checkFund, checkMonth, fundLabel, monthName, salaryDue } from './funds';

const SALARY_CATEGORY = 'Salaires et primes';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const name = (employee: { firstName: string; lastName: string }) => `${employee.firstName} ${employee.lastName}`.trim();
const amountOf = (value: unknown, label = 'Montant') => {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) throw new BadRequestException(`${label} invalide (nombre entier de F CFA).`);
  return amount;
};
const textOf = (value: unknown, label: string, max: number, required = false) => {
  const text = String(value ?? '').trim();
  if (required && !text) throw new BadRequestException(`${label} obligatoire.`);
  if (text.length > max) throw new BadRequestException(`${label} trop long (${max} caractères au maximum).`);
  return text || null;
};

type EmployeeBody = { firstName?: string; lastName?: string; job?: string; phone?: string; fundKey?: string; startMonth?: string; endMonth?: string | null; amount?: unknown; notes?: string };

/**
 * Staff and salaries: every person paid by the school, with or without an account in the application, with the
 * pot of the monthly report that pays them. A raise is a new dated rate. Each payment writes its line in the
 * cash book ("Salaires et primes"); a mistake is cancelled with a reason, together with its cash book line.
 */
@Injectable()
export class SalariesService {
  constructor(private readonly prisma: PrismaService) {}

  private audit(tx: Prisma.TransactionClient, action: string, entityId: string, author: ReturnType<typeof actorStamp>, details: object, reason?: string) {
    return tx.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, reason: reason || null, details: JSON.stringify(details) } });
  }

  funds() { return FUNDS; }

  async employees() {
    const rows = await this.prisma.employee.findMany({ include: { rates: { orderBy: { fromMonth: 'desc' } } }, orderBy: [{ endMonth: 'asc' }, { lastName: 'asc' }, { firstName: 'asc' }] });
    const month = new Date().toISOString().slice(0, 7);
    return rows.map(row => ({ ...row, name: name(row), fundLabel: fundLabel(row.fundKey), currentSalary: salaryDue({ ...row, endMonth: null, startMonth: '0000-00' }, month), active: !row.endMonth || row.endMonth >= month }));
  }

  async createEmployee(body: EmployeeBody, actor: ActingUser) {
    const author = actorStamp(actor);
    const firstName = textOf(body?.firstName, 'Prénom', 80, true)!, lastName = textOf(body?.lastName, 'Nom', 80, true)!;
    const job = textOf(body?.job, 'Fonction', 80, true)!;
    const fundKey = checkFund(body?.fundKey || 'MENSUALITES', false)!;
    const startMonth = checkMonth(body?.startMonth, 'Premier mois payé');
    const amount = body?.amount === undefined || body?.amount === null || body?.amount === '' ? null : amountOf(body?.amount, 'Salaire mensuel');
    return this.prisma.$transaction(async tx => {
      const employee = await tx.employee.create({ data: { firstName, lastName, job, phone: textOf(body.phone, 'Téléphone', 30), fundKey, startMonth, notes: textOf(body.notes, 'Note', 300) } });
      if (amount) await tx.salaryRate.create({ data: { employeeId: employee.id, fromMonth: startMonth, amount, reason: 'Salaire à l’embauche', actorName: author.name } });
      await this.audit(tx, 'EMPLOYEE_CREATED', employee.id, author, { name: name(employee), job, fund: fundLabel(fundKey), startMonth, amount });
      return employee;
    });
  }

  /** Name, job, phone, pot, note and the last month paid (a departure); the salary changes with a dated rate. */
  async updateEmployee(id: string, body: EmployeeBody, actor: ActingUser) {
    const author = actorStamp(actor);
    const current = await this.prisma.employee.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Employé introuvable.');
    const data: Prisma.EmployeeUpdateInput = {};
    if (body?.firstName !== undefined) data.firstName = textOf(body.firstName, 'Prénom', 80, true)!;
    if (body?.lastName !== undefined) data.lastName = textOf(body.lastName, 'Nom', 80, true)!;
    if (body?.job !== undefined) data.job = textOf(body.job, 'Fonction', 80, true)!;
    if (body?.phone !== undefined) data.phone = textOf(body.phone, 'Téléphone', 30);
    if (body?.notes !== undefined) data.notes = textOf(body.notes, 'Note', 300);
    if (body?.fundKey !== undefined) data.fundKey = checkFund(body.fundKey, false)!;
    if (body?.endMonth !== undefined) {
      const endMonth = body.endMonth ? checkMonth(body.endMonth, 'Dernier mois payé') : null;
      if (endMonth && endMonth < current.startMonth) throw new BadRequestException('Le dernier mois payé précède le premier.');
      data.endMonth = endMonth;
    }
    if (!Object.keys(data).length) throw new BadRequestException('Aucune modification.');
    return this.prisma.$transaction(async tx => {
      const updated = await tx.employee.update({ where: { id }, data });
      await this.audit(tx, 'EMPLOYEE_UPDATED', id, author, { name: name(updated), before: { job: current.job, fund: current.fundKey, endMonth: current.endMonth }, after: { job: updated.job, fund: updated.fundKey, endMonth: updated.endMonth } });
      return updated;
    });
  }

  /** A raise (or a decrease) from a month on. The months already past keep their salary. */
  async addRate(id: string, body: { fromMonth?: string; amount?: unknown; reason?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const employee = await this.prisma.employee.findUnique({ where: { id } });
    if (!employee) throw new NotFoundException('Employé introuvable.');
    const fromMonth = checkMonth(body?.fromMonth, 'Mois de départ');
    if (fromMonth < employee.startMonth) throw new BadRequestException('Ce mois précède l’embauche.');
    const amount = amountOf(body?.amount, 'Nouveau salaire');
    const reason = textOf(body?.reason, 'Motif', 200, true)!;
    return this.prisma.$transaction(async tx => {
      const rate = await tx.salaryRate.upsert({ where: { employeeId_fromMonth: { employeeId: id, fromMonth } }, create: { employeeId: id, fromMonth, amount, reason, actorName: author.name }, update: { amount, reason, actorName: author.name } });
      await this.audit(tx, 'SALARY_RATE_SET', id, author, { name: name(employee), fromMonth, amount, reason });
      return rate;
    });
  }

  /** The month's payroll: every person employed that month, what is due, what was paid and what remains. */
  async payroll(monthInput: unknown) {
    const month = checkMonth(monthInput);
    const [employees, payments] = await Promise.all([
      this.prisma.employee.findMany({ include: { rates: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
      this.prisma.salaryPayment.findMany({ where: { month }, orderBy: { paidOn: 'asc' } }),
    ]);
    const rows = employees.map(employee => {
      const own = payments.filter(payment => payment.employeeId === employee.id);
      const paid = own.filter(payment => !payment.cancelledAt).reduce((sum, payment) => sum + payment.amount, 0);
      const due = salaryDue(employee, month);
      return { employeeId: employee.id, name: name(employee), job: employee.job, fundKey: employee.fundKey, fundLabel: fundLabel(employee.fundKey), due, paid, remaining: Math.max(0, due - paid), payments: own };
    }).filter(row => row.due > 0 || row.payments.length);
    const total = (key: 'due' | 'paid' | 'remaining') => rows.reduce((sum, row) => sum + row[key], 0);
    return { month, monthLabel: monthName(month), rows, totals: { due: total('due'), paid: total('paid'), remaining: total('remaining'), count: rows.length }, paymentMethods: PAYMENT_METHODS };
  }

  private async salaryCategory(tx: Prisma.TransactionClient) {
    const found = await tx.cashbookCategory.findFirst({ where: { name: SALARY_CATEGORY, direction: 'OUT' }, orderBy: { createdAt: 'asc' } });
    if (found) return found;
    const fields = DEFAULT_CATEGORIES.find(category => category.name === SALARY_CATEGORY)?.fields || [];
    return tx.cashbookCategory.create({ data: { name: SALARY_CATEGORY, direction: 'OUT', fields: fields as any, sortOrder: 0 } });
  }

  /** Pays a salary (all or part of it) and writes the matching line in the cash book, in one transaction. */
  async pay(body: { employeeId?: string; month?: string; amount?: unknown; paidOn?: string; paymentMethod?: string; note?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const month = checkMonth(body?.month, 'Mois du salaire');
    const amount = amountOf(body?.amount);
    const paidOn = String(body?.paidOn || new Date().toISOString().slice(0, 10));
    if (!DAY.test(paidOn) || Number.isNaN(new Date(`${paidOn}T00:00:00Z`).getTime()) || new Date(`${paidOn}T00:00:00Z`).toISOString().slice(0, 10) !== paidOn) throw new BadRequestException('Date de paiement invalide.');
    if (new Date(`${paidOn}T00:00:00Z`).getTime() > Date.now() + 24 * 3600 * 1000) throw new BadRequestException('La date ne peut pas être dans le futur.');
    const paymentMethod = String(body?.paymentMethod || 'CASH');
    if (!PAYMENT_METHODS[paymentMethod]) throw new BadRequestException('Mode de paiement invalide.');
    const note = textOf(body?.note, 'Note', 200);
    return this.prisma.$transaction(async tx => {
      // One payment at a time per employee: two clicks cannot pay the same salary twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'SALARY:' + String(body?.employeeId || '')}))`;
      const employee = await tx.employee.findUnique({ where: { id: String(body?.employeeId || '') }, include: { rates: true } });
      if (!employee) throw new NotFoundException('Employé introuvable.');
      const due = salaryDue(employee, month);
      if (!due) throw new BadRequestException(`${name(employee)} n’est pas payé(e) pour ${monthName(month)} (hors de sa période d’emploi ou sans salaire).`);
      const paid = (await tx.salaryPayment.aggregate({ where: { employeeId: employee.id, month, cancelledAt: null }, _sum: { amount: true } }))._sum.amount || 0;
      if (paid + amount > due && !note) throw new BadRequestException(`Il reste ${(due - paid).toLocaleString('fr-FR')} F à verser. Pour une prime ou un rappel au-delà du salaire, indiquez le motif dans la note.`);
      const category = await this.salaryCategory(tx);
      const year = paidOn.slice(0, 4), suffix = randomBytes(3).toString('hex').toUpperCase();
      const entry = await tx.cashbookEntry.create({ data: {
        number: `DEP-${year}-${suffix}`, categoryId: category.id, direction: 'OUT', amount, date: new Date(`${paidOn}T12:00:00Z`), label: `Salaire ${monthName(month)} – ${name(employee)}`, paymentMethod, fundKey: employee.fundKey,
        details: [{ key: 'employe', label: 'Employé', value: name(employee) }, { key: 'mois_concerne', label: 'Mois concerné', value: monthName(month) }, ...(note ? [{ key: 'note', label: 'Note', value: note }] : [])],
        createdById: author.id, createdByName: author.name, createdByRole: author.role,
      } });
      const payment = await tx.salaryPayment.create({ data: { number: `SAL-${year}-${suffix}`, employeeId: employee.id, month, amount, paidOn: new Date(`${paidOn}T12:00:00Z`), paymentMethod, note, cashbookEntryId: entry.id, actorId: author.id, actorName: author.name } });
      await this.audit(tx, 'SALARY_PAID', payment.id, author, { number: payment.number, cashbook: entry.number, name: name(employee), month, amount, due, paidBefore: paid });
      return payment;
    });
  }

  async cancelPayment(id: string, reason: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    const text = String(reason || '').trim();
    if (text.length < 5) throw new BadRequestException('Indiquez le motif de l’annulation (5 caractères au moins).');
    return this.prisma.$transaction(async tx => {
      const payment = await tx.salaryPayment.findUnique({ where: { id } });
      if (!payment) throw new NotFoundException('Paiement introuvable.');
      const done = await tx.salaryPayment.updateMany({ where: { id, cancelledAt: null }, data: { cancelledAt: new Date(), cancellationReason: text.slice(0, 300), cancelledByName: author.name } });
      if (done.count !== 1) throw new BadRequestException('Ce paiement est déjà annulé.');
      await tx.cashbookEntry.updateMany({ where: { id: payment.cashbookEntryId, cancelledAt: null }, data: { cancelledAt: new Date(), cancellationReason: `Paiement de salaire ${payment.number} annulé : ${text}`.slice(0, 300), cancelledByName: author.name } });
      await this.audit(tx, 'SALARY_PAYMENT_CANCELLED', id, author, { number: payment.number, amount: payment.amount, month: payment.month }, text);
      return tx.salaryPayment.findUnique({ where: { id } });
    });
  }
}
