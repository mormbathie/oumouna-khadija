import { clockingStaffWhere } from '../auth/teacher-scope';
import { PrismaService } from '../prisma/prisma.service';

// Figures of the director's reports. Dakar is UTC all year: a day is [D 00:00Z, D+1 00:00Z).

export const METHOD_LABELS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK_TRANSFER: 'Virement', BANK: 'Banque', CHECK: 'Chèque', OTHER: 'Autre' };
export const TYPE_LABELS: Record<string, string> = { TUITION: 'Mensualités', REGISTRATION: 'Inscriptions', CANTEEN: 'Cantine', UNIFORM: 'Tenues', TRANSPORT: 'Transport', OTHER: 'Autres frais', KIMONO: 'Kimono', KARATE: 'Taekwondo' };
const DISCOUNT_LABELS: Record<string, string> = { DISCOUNT: 'Réduction', SOCIAL_CASE: 'Cas social', STAFF_CHILD_NP: 'Enfant du personnel (NP)', STAFF_CHILD_P: 'Enfant du personnel (P)' };

/** Actions of the day the director should know about. */
export const WATCHED_ACTIONS: Record<string, string> = {
  PAYMENT_CORRECTED: 'Paiement corrigé',
  PAYMENT_CANCELLED: 'Paiement annulé',
  INVOICE_CANCELLED: 'Facture annulée',
  REFUND_RECORDED: 'Remboursement',
  CASHBOOK_ENTRY_UPDATED: 'Dépense / recette corrigée',
  CASHBOOK_ENTRY_CANCELLED: 'Dépense / recette annulée',
  REGISTRATION_DISCOUNT_APPROVED: 'Réduction sur l’inscription',
  TUITION_YEAR_DISCOUNT_SET: 'Réduction annuelle accordée ou modifiée',
  TUITION_YEAR_DISCOUNT_REMOVED: 'Réduction annuelle retirée',
  STUDENT_DELETED: 'Élève supprimé',
  DATABASE_RESTORED: 'Base de données restaurée',
};

type Line = { label: string; amount: number };
const DAY_MS = 86400000;
const dayStart = (day: string) => new Date(`${day}T00:00:00Z`);
export const monthRange = (month: string) => {
  const [year, m] = month.split('-').map(Number);
  return { gte: new Date(Date.UTC(year, m - 1, 1)), lt: new Date(Date.UTC(year, m, 1)) };
};
const dayRange = (day: string) => ({ gte: dayStart(day), lt: new Date(dayStart(day).getTime() + DAY_MS) });
const fullName = (row?: { firstName?: string | null; lastName?: string | null } | null) => `${row?.firstName || ''} ${row?.lastName || ''}`.trim() || '—';
const round = (value: number) => Math.round(value || 0);
const sortLines = (map: Map<string, number>, labels: Record<string, string> = {}): Line[] =>
  [...map].filter(([, amount]) => amount !== 0).map(([key, amount]) => ({ label: labels[key] || key, amount: round(amount) })).sort((a, b) => b.amount - a.amount);
const add = (map: Map<string, number>, key: string, amount: number) => map.set(key, (map.get(key) || 0) + amount);
const parse = (details: string) => { try { const value = JSON.parse(details); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };

/** Money in (school fees net of refunds) and the cash book over a period. */
async function money(prisma: PrismaService, range: { gte: Date; lt: Date }) {
  const [payments, refunds, entries] = await Promise.all([
    prisma.payment.findMany({ where: { paymentDate: range, cancelledAt: null }, select: { amount: true, paymentMethod: true, invoice: { select: { type: true, category: true } } } }),
    prisma.refund.findMany({ where: { refundedOn: range }, select: { amount: true, paymentMethod: true, payment: { select: { invoice: { select: { type: true, category: true } } } } } }),
    prisma.cashbookEntry.findMany({ where: { date: range, cancelledAt: null }, select: { amount: true, direction: true, paymentMethod: true, category: { select: { name: true } } } }),
  ]);
  const byMethod = new Map<string, number>(), byType = new Map<string, number>(), expenses = new Map<string, number>(), incomes = new Map<string, number>();
  for (const payment of payments) { add(byMethod, payment.paymentMethod, payment.amount); add(byType, payment.invoice.category || payment.invoice.type, payment.amount); }
  for (const refund of refunds) { add(byMethod, refund.paymentMethod, -refund.amount); add(byType, refund.payment.invoice.category || refund.payment.invoice.type, -refund.amount); }
  for (const entry of entries) add(entry.direction === 'OUT' ? expenses : incomes, entry.category.name, entry.amount);
  const gross = payments.reduce((sum, row) => sum + row.amount, 0), refunded = refunds.reduce((sum, row) => sum + row.amount, 0);
  const expenseTotal = entries.filter(row => row.direction === 'OUT').reduce((sum, row) => sum + row.amount, 0);
  const incomeTotal = entries.filter(row => row.direction !== 'OUT').reduce((sum, row) => sum + row.amount, 0);
  return {
    collected: { gross: round(gross), refunded: round(refunded), net: round(gross - refunded), receipts: payments.length, byMethod: sortLines(byMethod, METHOD_LABELS), byType: sortLines(byType, TYPE_LABELS) },
    cashbook: { expenses: round(expenseTotal), incomes: round(incomeTotal), expensesByCategory: sortLines(expenses), incomesByCategory: sortLines(incomes), entries: entries.length },
    balance: round(gross - refunded + incomeTotal - expenseTotal),
  };
}

// Staff who clock in: teachers and the oustaz of the Quran circles.
const teachersWhere = clockingStaffWhere;

export async function buildDailyReport(prisma: PrismaService, day: string) {
  const range = dayRange(day);
  const [cash, closing, attendance, classrooms, enrollments, departures, teachers, staff, audits] = await Promise.all([
    money(prisma, range),
    prisma.cashClosing.findUnique({ where: { day } }),
    prisma.attendance.findMany({ where: { date: range }, select: { status: true, classroomId: true, student: { select: { firstName: true, lastName: true } } } }),
    prisma.classroom.findMany({ where: { academicYear: { isCurrent: true } }, select: { id: true, name: true, level: true }, orderBy: [{ level: 'asc' }, { name: 'asc' }] }),
    prisma.enrollment.findMany({ where: { createdAt: range, status: 'REGISTERED' }, select: { registrationKind: true, student: { select: { firstName: true, lastName: true, matricule: true } }, classroom: { select: { name: true } } } }),
    prisma.studentDeparture.findMany({ where: { createdAt: range }, select: { reason: true, student: { select: { firstName: true, lastName: true, matricule: true } } } }),
    prisma.user.findMany({ where: teachersWhere, select: { id: true, firstName: true, lastName: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
    prisma.staffAttendance.findMany({ where: { date: dayStart(day) }, select: { teacherId: true, status: true, minutesLate: true, checkInAt: true, reason: true } }),
    prisma.businessAudit.findMany({ where: { createdAt: range, action: { in: Object.keys(WATCHED_ACTIONS) } }, orderBy: { createdAt: 'asc' }, take: 200 }),
  ]);

  const classNames = new Map(classrooms.map(row => [row.id, row.name]));
  const perClass = new Map<string, { classroom: string; marked: number; present: number; absent: number; late: number; excused: number; absentees: string[] }>();
  for (const row of attendance) {
    const entry = perClass.get(row.classroomId) || { classroom: classNames.get(row.classroomId) || 'Classe', marked: 0, present: 0, absent: 0, late: 0, excused: 0, absentees: [] };
    entry.marked++;
    if (row.status === 'PRESENT') entry.present++;
    if (row.status === 'LATE') entry.late++;
    if (row.status === 'EXCUSED') entry.excused++;
    if (row.status === 'ABSENT') { entry.absent++; entry.absentees.push(fullName(row.student)); }
    perClass.set(row.classroomId, entry);
  }
  const marked = attendance.length, present = attendance.filter(row => row.status === 'PRESENT' || row.status === 'LATE').length;

  const byTeacher = new Map(staff.map(row => [row.teacherId, row]));
  const staffRows = teachers.map(teacher => ({ name: fullName(teacher), record: byTeacher.get(teacher.id) }));
  const late = staffRows.filter(row => row.record?.status === 'LATE').map(row => ({ name: row.name, minutes: row.record!.minutesLate }));
  const absent = staffRows.filter(row => row.record?.status === 'ABSENT' || row.record?.status === 'EXCUSED').map(row => ({ name: row.name, reason: row.record!.reason || (row.record!.status === 'EXCUSED' ? 'Absence excusée' : '') }));
  const missing = staffRows.filter(row => !row.record).map(row => row.name);

  return {
    kind: 'DAILY' as const, day,
    ...cash,
    closing: closing ? { closed: true, by: closing.actorName, expectedCash: round(closing.expectedCash), countedCash: round(closing.countedCash), difference: round(closing.difference) } : { closed: false },
    pupils: {
      attendance: { marked, present, absent: attendance.filter(row => row.status === 'ABSENT').length, late: attendance.filter(row => row.status === 'LATE').length,
        excused: attendance.filter(row => row.status === 'EXCUSED').length, rate: marked ? Math.round((present / marked) * 1000) / 10 : null,
        classes: [...perClass.values()].sort((a, b) => b.absent + b.late - (a.absent + a.late)),
        classesWithoutRollCall: classrooms.filter(row => !perClass.has(row.id)).map(row => row.name) },
      enrollments: enrollments.map(row => ({ name: fullName(row.student), matricule: row.student.matricule, classroom: row.classroom.name, kind: row.registrationKind === 'RENEWAL' ? 'Réinscription' : 'Nouvelle inscription' })),
      departures: departures.map(row => ({ name: fullName(row.student), matricule: row.student.matricule, reason: row.reason })),
    },
    staff: { total: teachers.length, present: staffRows.filter(row => row.record?.status === 'PRESENT').length, late, absent, missing },
    alerts: audits.map(row => {
      const details = parse(row.details);
      const amount = details.amount ?? details.correctedAmount ?? details.discountAmount ?? null;
      return { time: row.createdAt.toISOString().slice(11, 16), action: WATCHED_ACTIONS[row.action] || row.action, by: row.actorName, reason: row.reason || (typeof details.reason === 'string' ? details.reason : null),
        amount: typeof amount === 'number' ? round(amount) : null,
        reference: details.paymentNumber || details.originalPaymentNumber || details.invoiceNumber || details.number || details.refundNumber || null,
        discountType: details.type ? DISCOUNT_LABELS[details.type] || null : null };
    }),
  };
}

export async function buildMonthlyReport(prisma: PrismaService, month: string, now = new Date()) {
  const range = monthRange(month);
  const year = await prisma.academicYear.findFirst({ where: { isCurrent: true } });
  const yearScope = year ? { academicYearId: year.id } : {};
  const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const firstDay = range.gte, lastDay = new Date(range.lt.getTime() - DAY_MS);

  const [cash, dueInvoices, openInvoices, enrollments, departures, attendance, classrooms, teachers, staff, discounts, monthDiscounts] = await Promise.all([
    money(prisma, range),
    prisma.invoice.findMany({ where: { cancelledAt: null, dueDate: range, ...yearScope }, select: { amount: true, paidAmount: true } }),
    prisma.invoice.findMany({ where: { cancelledAt: null, balance: { gt: 0 }, ...yearScope }, select: { balance: true, dueDate: true, studentId: true,
      student: { select: { parentId: true, parent: { select: { firstName: true, lastName: true, phone: true } }, enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, select: { classroom: { select: { name: true } } } } } } } }),
    prisma.enrollment.findMany({ where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, select: { enrollmentDate: true, createdAt: true, student: { select: { departure: { select: { departedOn: true } } } } } }),
    prisma.studentDeparture.findMany({ where: { departedOn: range }, select: { reason: true, student: { select: { firstName: true, lastName: true, matricule: true } } } }),
    prisma.attendance.groupBy({ by: ['classroomId', 'status'], where: { date: range }, _count: { _all: true } }),
    prisma.classroom.findMany({ where: { academicYear: { isCurrent: true } }, select: { id: true, name: true, level: true }, orderBy: [{ level: 'asc' }, { name: 'asc' }] }),
    prisma.user.findMany({ where: teachersWhere, select: { id: true, firstName: true, lastName: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
    prisma.staffAttendance.findMany({ where: { date: range }, select: { teacherId: true, status: true, minutesLate: true } }),
    prisma.tuitionDiscount.findMany({ where: yearScope, select: { amount: true } }),
    prisma.invoice.aggregate({ where: { cancelledAt: null, type: 'TUITION', billingMonth: month, discountAmount: { gt: 0 }, ...yearScope }, _sum: { discountAmount: true }, _count: { _all: true } }),
  ]);

  const expected = dueInvoices.reduce((sum, row) => sum + row.amount, 0), paidOnDue = dueInvoices.reduce((sum, row) => sum + row.paidAmount, 0);

  const families = new Map<string, { name: string; phone: string | null; balance: number; pupils: Set<string> }>();
  const classes = new Map<string, number>();
  const latePupils = new Set<string>();
  for (const invoice of openInvoices) {
    const key = invoice.student.parentId || `eleve:${invoice.studentId}`;
    const family = families.get(key) || { name: invoice.student.parent ? fullName(invoice.student.parent) : 'Famille sans parent enregistré', phone: invoice.student.parent?.phone || null, balance: 0, pupils: new Set<string>() };
    family.balance += invoice.balance; family.pupils.add(invoice.studentId); families.set(key, family);
    add(classes, invoice.student.enrollments[0]?.classroom.name || 'Sans classe', invoice.balance);
    if (invoice.dueDate < today) latePupils.add(invoice.studentId);
  }

  const enrolledOn = (date: Date) => enrollments.filter(row => row.enrollmentDate <= date && !(row.student.departure && row.student.departure.departedOn <= date)).length;
  const arrivals = enrollments.filter(row => row.createdAt >= range.gte && row.createdAt < range.lt).length;

  const classNames = new Map(classrooms.map(row => [row.id, row.name]));
  const perClass = new Map<string, { classroom: string; marked: number; present: number; absent: number; late: number }>();
  for (const row of attendance) {
    const entry = perClass.get(row.classroomId) || { classroom: classNames.get(row.classroomId) || 'Classe', marked: 0, present: 0, absent: 0, late: 0 };
    const count = row._count._all;
    entry.marked += count;
    if (row.status === 'PRESENT' || row.status === 'LATE') entry.present += count;
    if (row.status === 'LATE') entry.late += count;
    if (row.status === 'ABSENT') entry.absent += count;
    perClass.set(row.classroomId, entry);
  }
  const totalMarked = [...perClass.values()].reduce((sum, row) => sum + row.marked, 0), totalPresent = [...perClass.values()].reduce((sum, row) => sum + row.present, 0);

  const staffByTeacher = new Map<string, { present: number; late: number; minutesLate: number; absent: number }>();
  for (const row of staff) {
    const entry = staffByTeacher.get(row.teacherId) || { present: 0, late: 0, minutesLate: 0, absent: 0 };
    if (row.status === 'PRESENT') entry.present++;
    if (row.status === 'LATE') { entry.late++; entry.minutesLate += row.minutesLate; }
    if (row.status === 'ABSENT' || row.status === 'EXCUSED') entry.absent++;
    staffByTeacher.set(row.teacherId, entry);
  }

  return {
    kind: 'MONTHLY' as const, month,
    ...cash,
    recovery: { expected: round(expected), paid: round(paidOnDue), rate: expected ? Math.round((paidOnDue / expected) * 1000) / 10 : null,
      outstanding: round(openInvoices.reduce((sum, row) => sum + row.balance, 0)), latePupils: latePupils.size },
    topFamilies: [...families.values()].sort((a, b) => b.balance - a.balance).slice(0, 10).map(row => ({ name: row.name, phone: row.phone, pupils: row.pupils.size, balance: round(row.balance) })),
    classBalances: [...classes].map(([classroom, balance]) => ({ classroom, balance: round(balance) })).sort((a, b) => b.balance - a.balance).slice(0, 10),
    headcount: { start: enrolledOn(new Date(firstDay.getTime() - 1)), end: enrolledOn(lastDay < today ? lastDay : today), arrivals,
      departures: departures.map(row => ({ name: fullName(row.student), matricule: row.student.matricule, reason: row.reason })) },
    attendance: { rate: totalMarked ? Math.round((totalPresent / totalMarked) * 1000) / 10 : null,
      classes: [...perClass.values()].map(row => ({ ...row, rate: row.marked ? Math.round((row.present / row.marked) * 1000) / 10 : null })).sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101)) },
    staff: teachers.map(teacher => ({ name: fullName(teacher), ...(staffByTeacher.get(teacher.id) || { present: 0, late: 0, minutesLate: 0, absent: 0 }) }))
      .filter(row => row.late || row.absent).sort((a, b) => b.absent - a.absent || b.minutesLate - a.minutesLate),
    discounts: { pupils: discounts.length, perMonth: round(discounts.reduce((sum, row) => sum + row.amount, 0)),
      monthInvoices: monthDiscounts._count._all, monthLoss: round(monthDiscounts._sum.discountAmount || 0) },
  };
}

export type DailyReportData = Awaited<ReturnType<typeof buildDailyReport>>;
export type MonthlyReportData = Awaited<ReturnType<typeof buildMonthlyReport>>;
