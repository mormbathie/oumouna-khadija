import { collectionPeriod, type CollectionFilter } from './collection-period';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Gender, StudentStatus, InvoiceStatus, AttendanceStatus } from '@prisma/client';
import { dayKey, monthKey, netBy, regimeSplit, schoolYearMonths } from './dashboard-overview';

@Injectable()
export class DashboardService {
  constructor(private prisma: PrismaService) {}

  async getSummary(filter: CollectionFilter = {}) {
    const period = collectionPeriod(filter);
    const collectedPayments = await this.prisma.payment.findMany({
      where: { ...period.where, cancelledAt: null }, select: { amount: true, invoice: { select: { type: true, category: true } } },
    });
    const byCategory: Record<string, number> = {};
    for (const payment of collectedPayments) {
      const category = payment.invoice.category || payment.invoice.type;
      byCategory[category] = (byCategory[category] || 0) + payment.amount;
    }
    const periodRefunds = await this.prisma.refund.findMany({ where: period.start ? { refundedOn: { gte: new Date(period.start + 'T00:00:00Z'), lt: new Date(new Date(period.end! + 'T00:00:00Z').getTime() + 86400000) } } : {}, select: { amount: true, payment: { select: { invoice: { select: { type: true, category: true } } } } } });
    const gross = collectedPayments.reduce((sum, p) => sum + p.amount, 0);
    const refunds = periodRefunds.reduce((sum, r) => sum + r.amount, 0);
    for (const r of periodRefunds) { const key = r.payment.invoice.category || r.payment.invoice.type; byCategory[key] = (byCategory[key] || 0) - r.amount; }
    const collection = { gross, refunds, mode: period.mode, start: period.start, end: period.end,
      total: gross - refunds, count: collectedPayments.length, byCategory };
    const currentYear = await this.prisma.academicYear.findFirst({
      where: { isCurrent: true },
    });

    const [
      totalStudents,
      maleStudents,
      femaleStudents,
      totalClasses,
      totalParents,
      invoices,
      recentPayments,
      todayAttendances,
      classesWithCount,
      recentStudents,
    ] = await Promise.all([
      this.prisma.student.count({ where: { status: StudentStatus.ACTIVE } }),
      this.prisma.student.count({ where: { gender: Gender.MALE, status: StudentStatus.ACTIVE } }),
      this.prisma.student.count({ where: { gender: Gender.FEMALE, status: StudentStatus.ACTIVE } }),
      this.prisma.classroom.count({ where: { academicYear: { isCurrent: true } } }),
      this.prisma.parent.count(),
      this.prisma.invoice.findMany({
        where: { cancelledAt: null, ...(currentYear ? { academicYearId: currentYear.id } : {}) },
        select: { amount: true, paidAmount: true, balance: true, status: true },
      }),
      this.prisma.payment.findMany({
        where: { cancelledAt: null },
        take: 5,
        orderBy: { paymentDate: 'desc' },
        include: {
          invoice: {
            include: { student: true },
          },
        },
      }),
      this.prisma.attendance.findMany({
        where: {
          date: {
            gte: new Date(new Date().setHours(0, 0, 0, 0)),
          },
        },
      }),
      this.prisma.classroom.findMany({
        where: { academicYear: { isCurrent: true } },
        select: {
          id: true,
          name: true,
          level: true,
          capacity: true,
          _count: { select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' } } } } },
        },
        orderBy: { level: 'asc' },
      }),
      this.prisma.student.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        include: {
          parent: true,
          enrollments: {
            include: { classroom: true },
            take: 1,
          },
        },
      }),
    ]);

    // Financial sums
    const totalInvoiced = invoices.reduce((acc, curr) => acc + curr.amount, 0);
    const grossCollected = invoices.reduce((acc, curr) => acc + curr.paidAmount, 0);
    const refundSum = await this.prisma.refund.aggregate({ where: currentYear ? { payment: { invoice: { academicYearId: currentYear.id } } } : {}, _sum: { amount: true } });
    const totalRefunded = refundSum._sum.amount || 0;
    const totalCollected = grossCollected - totalRefunded;
    const totalBalance = invoices.reduce((acc, curr) => acc + curr.balance, 0);
    const recoveryRate = totalInvoiced > 0 ? Math.round((grossCollected / totalInvoiced) * 1000) / 10 : 0;

    // Today attendance rate
    const totalToday = todayAttendances.length;
    const presentToday = todayAttendances.filter((a) => a.status === AttendanceStatus.PRESENT || a.status === AttendanceStatus.LATE).length;
    // No roll call yet today: no rate (never an invented figure).
    const todayAttendanceRate = totalToday > 0 ? Math.round((presentToday / totalToday) * 1000) / 10 : null;

    return {
      collection,
      academicYear: currentYear?.name || '2026-2027',
      counts: {
        totalStudents,
        maleStudents,
        femaleStudents,
        totalClasses,
        totalParents,
      },
      finances: {
        totalInvoiced,
        totalCollected, grossCollected, totalRefunded,
        totalBalance,
        recoveryRate,
        unpaidInvoicesCount: invoices.filter((i) => i.status === InvoiceStatus.UNPAID).length,
      },
      attendance: {
        rate: todayAttendanceRate,
        totalMarked: totalToday,
      },
      classesDistribution: classesWithCount.map((c) => ({
        id: c.id,
        name: c.name,
        level: c.level,
        capacity: c.capacity,
        studentsCount: c._count.enrollments,
        occupancyRate: Math.round((c._count.enrollments / c.capacity) * 100),
      })),
      recentPayments,
      recentStudents,
    };
  }

  /** Monthly trend, regime split, follow-ups and today's roll call for the home dashboard. */
  async getOverview(now = new Date()) {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    const start = year?.startDate ?? new Date(Date.UTC(now.getUTCFullYear() - (now.getUTCMonth() < 8 ? 1 : 0), 8, 1));
    const end = year?.endDate ?? new Date(Date.UTC(start.getUTCFullYear() + 1, 6, 31));
    const months = schoolYearMonths(start, end, now);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const days = Array.from({ length: Math.round((nextMonth.getTime() - monthStart.getTime()) / 86400000) }, (_, i) => dayKey(new Date(monthStart.getTime() + i * 86400000)));
    const from = new Date(months[0] + '-01T00:00:00Z');
    const today = new Date(dayKey(now) + 'T00:00:00Z');
    const yearScope = year ? { academicYearId: year.id } : {};
    const [payments, refunds, enrolled, balances, overdueInvoices, lateReturns, attendance] = await Promise.all([
      this.prisma.payment.findMany({ where: { cancelledAt: null, paymentDate: { gte: from, lt: nextMonth } }, select: { amount: true, paymentDate: true } }),
      this.prisma.refund.findMany({ where: { refundedOn: { gte: from, lt: nextMonth } }, select: { amount: true, refundedOn: true } }),
      this.prisma.enrollment.findMany({ where: { status: 'REGISTERED', academicYear: { isCurrent: true }, student: { status: StudentStatus.ACTIVE, departure: { is: null } } },
        select: { student: { select: { isBoarder: true } }, classroom: { select: { program: true } } } }),
      this.prisma.invoice.groupBy({ by: ['studentId'], where: { cancelledAt: null, balance: { gt: 0 }, ...yearScope }, _sum: { balance: true }, orderBy: { _sum: { balance: 'desc' } }, take: 5 }),
      this.prisma.invoice.count({ where: { cancelledAt: null, balance: { gt: 0 }, dueDate: { lt: today }, ...yearScope } }),
      this.prisma.boardingLeave.count({ where: { returnedAt: null, expectedReturnAt: { lt: now } } }),
      this.prisma.attendance.groupBy({ by: ['status'], where: { date: { gte: today, lt: new Date(today.getTime() + 86400000) } }, _count: { _all: true } }),
    ]);
    const students = await this.prisma.student.findMany({ where: { id: { in: balances.map(row => row.studentId) } },
      select: { id: true, firstName: true, lastName: true, matricule: true, enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, select: { classroom: { select: { name: true } } } } } });
    const byId = new Map(students.map(student => [student.id, student]));
    const roll = Object.fromEntries(attendance.map(row => [row.status, row._count._all])) as Record<string, number>;
    const marked = Object.values(roll).reduce((sum, n) => sum + n, 0);
    const present = (roll[AttendanceStatus.PRESENT] || 0) + (roll[AttendanceStatus.LATE] || 0);
    return {
      today: dayKey(now),
      monthly: netBy(months, payments, refunds, monthKey).map(row => ({ month: row.key, amount: row.amount })),
      daily: netBy(days, payments, refunds, dayKey).map(row => ({ day: row.key, amount: row.amount })),
      regime: regimeSplit(enrolled.map(row => ({ isBoarder: row.student.isBoarder, program: row.classroom.program }))),
      topBalances: balances.map(row => {
        const student = byId.get(row.studentId);
        return { studentId: row.studentId, name: student ? `${student.firstName} ${student.lastName}` : '—', matricule: student?.matricule, classroom: student?.enrollments[0]?.classroom.name || null, balance: Math.round(row._sum.balance || 0) };
      }),
      followUps: { overdueInvoices, lateReturns },
      attendanceToday: { marked, present, absent: roll[AttendanceStatus.ABSENT] || 0, late: roll[AttendanceStatus.LATE] || 0, excused: roll[AttendanceStatus.EXCUSED] || 0,
        rate: marked ? Math.round((present / marked) * 1000) / 10 : null },
    };
  }
}
