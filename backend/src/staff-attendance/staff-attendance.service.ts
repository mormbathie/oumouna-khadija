import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AttendanceStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { clocksIn, clockingStaffWhere, holdsRole } from '../auth/teacher-scope';
import { GROUP_LABELS, SCHEDULE_GROUPS, ScheduleGroup, daySessions, parseSchedules, scheduleGroups, sessionIndex, toMinutes, validateSchedules } from './work-schedule';

@Injectable()
export class StaffAttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  private date(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Date invalide (AAAA-MM-JJ).');
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException('Date invalide.');
    return date;
  }

  private async settings() {
    return this.prisma.schoolCalendarSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  }

  private localTime(now: Date, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return { date: `${values.year}-${values.month}-${values.day}`, minutes: Number(values.hour) * 60 + Number(values.minute) };
  }

  async myCard(actor: { userId: string }) {
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, include: { staffCard: true } });
    if (!user || !clocksIn(user)) throw new ForbiddenException('Carte réservée au personnel qui pointe (enseignants et oustaz).');
    if (user.staffCard) return { code: `ASSTAFF1:${user.staffCard.token}` };
    const token = randomBytes(24).toString('hex');
    const saved = await this.prisma.staffQrCard.upsert({ where: { teacherId: user.id }, update: {}, create: { teacherId: user.id, token } });
    return { code: `ASSTAFF1:${saved.token}` };
  }

  async scan(code: string, actor: ActingUser, action?: 'arrival' | 'departure') {
    if (action !== undefined && !['arrival','departure'].includes(action)) throw new BadRequestException('Action de pointage invalide.');
    if (!/^ASSTAFF1:[0-9a-f]{48}$/.test(code || '')) throw new BadRequestException('QR code du personnel invalide.');
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      const card = await tx.staffQrCard.findUnique({ where: { token: code.slice(9) }, include: { teacher: true } });
      if (!card?.teacher || !clocksIn(card.teacher)) throw new NotFoundException('Membre du personnel introuvable.');
      return this.recordPunch(tx, card.teacher, actor, action);
    });
  }

  /**
   * One punch (arrival or departure) for the session of the day it belongs to: the morning, or the
   * afternoon (evening for the Quran circles) when the timetable has two sessions that day. Lateness
   * counts from the session's start; the day's minutesLate is the total of both sessions.
   */
  async recordPunch(tx: Prisma.TransactionClient, teacher: { id: string; firstName: string; lastName: string; email: string }, actor: ActingUser, action?: 'arrival' | 'departure') {
    const operator = actorStamp(actor);
    const settings = await tx.schoolCalendarSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
    const now = new Date(), local = this.localTime(now, settings.timeZone), date = this.date(local.date);
    const holiday = await tx.schoolHoliday.findUnique({ where: { date } });
    if (holiday) throw new BadRequestException(`Ce jour est férié : ${holiday.name}.`);
    const group = (await scheduleGroups(tx, [teacher.id])).get(teacher.id) || 'ELEMENTARY';
    const sessions = daySessions(parseSchedules(settings.workSchedules), group, date.getUTCDay());
    if (!sessions.length) throw new BadRequestException(`Pas de séance aujourd’hui dans l’horaire ${GROUP_LABELS[group]}.`);
    const existing = await tx.staffAttendance.findUnique({ where: { teacherId_date: { teacherId: teacher.id, date } } });
    const arrived = (index: number) => (index ? existing?.secondInAt : existing?.checkInAt) || null;
    const left = (index: number) => (index ? existing?.secondOutAt : existing?.checkOutAt) || null;
    const done = (event: string, index: number) => ({ teacher: this.safeTeacher(teacher), attendance: existing!, event, session: sessions[index], group });
    let intent = action;
    if (!intent) {
      const guess = sessionIndex(sessions, local.minutes, 'departure');
      intent = arrived(guess) ? 'departure' : 'arrival';
    }
    let index = sessionIndex(sessions, local.minutes, intent);
    if (intent === 'departure') {
      // Leaving in the afternoon without an afternoon arrival: it closes the morning, if still open.
      if (index === 1 && !arrived(1) && arrived(0) && !left(0)) index = 0;
      if (left(index)) return done('already-complete', index);
      if (!arrived(index)) throw new BadRequestException(sessions.length > 1 ? `Enregistrez votre arrivée (${sessions[index].label.toLowerCase()}) avant le départ.` : 'Enregistrez votre arrivée avant le départ.');
      if (!action && now.getTime() - arrived(index)!.getTime() < 30000) return done('already-arrived', index);
      const attendance = await tx.staffAttendance.update({ where: { id: existing!.id }, data: index
        ? { secondOutAt: now, secondOutByName: operator.name }
        : { checkOutAt: now, checkOutById: operator.id, checkOutByName: operator.name } });
      return { teacher: this.safeTeacher(teacher), attendance, event: 'departure', session: sessions[index], group };
    }
    if (arrived(index)) return done(left(index) ? 'already-complete' : 'already-arrived', index);
    const late = Math.max(0, local.minutes - toMinutes(sessions[index].start));
    const secondLate = index ? late : existing?.secondMinutesLate || 0;
    const firstLate = index ? Math.max(0, (existing?.minutesLate || 0) - (existing?.secondMinutesLate || 0)) : late;
    const minutesLate = firstLate + secondLate;
    const status = minutesLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;
    const stamp = index
      ? { secondInAt: now, secondInByName: operator.name, secondMinutesLate: late }
      : { checkInAt: now, checkInById: operator.id, checkInByName: operator.name };
    const attendance = await tx.staffAttendance.upsert({
      where: { teacherId_date: { teacherId: teacher.id, date } },
      update: { ...stamp, status, minutesLate, scheduleGroup: group },
      create: { teacherId: teacher.id, date, ...stamp, status, minutesLate, scheduleGroup: group },
    });
    return { teacher: this.safeTeacher(teacher), attendance, event: 'arrival', session: sessions[index], group };
  }

  async myHistory(actor: { userId: string }, start?: string, end?: string) {
    const teacher = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId } });
    if (!teacher || !clocksIn(teacher)) throw new ForbiddenException('Historique réservé au personnel qui pointe (enseignants et oustaz).');
    const records = await this.prisma.staffAttendance.findMany({
      where: { teacherId: teacher.id, date: { ...(start ? { gte: this.date(start) } : {}), ...(end ? { lte: this.date(end) } : {}) } },
      orderBy: { date: 'desc' }, take: 365,
    });
    const settings = await this.settings();
    const group = (await scheduleGroups(this.prisma, [teacher.id])).get(teacher.id)!;
    const schedules = parseSchedules(settings.workSchedules);
    return { teacher: this.safeTeacher(teacher), records, summary: this.summary(records),
      schedule: { group, label: GROUP_LABELS[group], week: schedules[group].map((_, day) => daySessions(schedules, group, day)) } };
  }

  async list(dateStr?: string) {
    const settings = await this.settings();
    const day = this.date(dateStr || this.localTime(new Date(), settings.timeZone).date);
    const teachers = await this.prisma.user.findMany({ where: clockingStaffWhere, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] });
    const records = await this.prisma.staffAttendance.findMany({ where: { date: day } });
    const byTeacher = new Map(records.map((record) => [record.teacherId, record]));
    const holiday = await this.prisma.schoolHoliday.findUnique({ where: { date: day } });
    const groups = await scheduleGroups(this.prisma, teachers.map(teacher => teacher.id));
    const schedules = parseSchedules(settings.workSchedules);
    const rows = teachers.map((teacher) => {
      const group = groups.get(teacher.id)!;
      return { ...this.safeTeacher(teacher), group, groupLabel: GROUP_LABELS[group], workSchedule: teacher.workSchedule || null,
        sessions: daySessions(schedules, group, day.getUTCDay()), attendance: byTeacher.get(teacher.id) || null };
    });
    // A rest day: nobody has a session (Saturday still has the Quran circles).
    const isRestDay = !rows.some(row => row.sessions.length);
    return { date: day.toISOString().slice(0, 10), isRestDay, holiday, teachers: rows };
  }

  async finalize(dateStr: string) {
    const settings = await this.settings();
    const today = this.localTime(new Date(), settings.timeZone).date;
    const day = this.date(dateStr);
    if (dateStr > today) throw new BadRequestException('Impossible de clôturer une date future.');
    const holiday = await this.prisma.schoolHoliday.findUnique({ where: { date: day } });
    if (holiday) throw new BadRequestException(`Ce jour est férié : ${holiday.name}.`);
    // Absent: only the staff whose timetable has a session that day.
    const staff = await this.prisma.user.findMany({ where: clockingStaffWhere, select: { id: true } });
    const groups = await scheduleGroups(this.prisma, staff.map(row => row.id));
    const schedules = parseSchedules(settings.workSchedules);
    const teachers = staff.filter(row => daySessions(schedules, groups.get(row.id)!, day.getUTCDay()).length);
    if (!teachers.length) throw new BadRequestException('Personne n’a de séance ce jour-là.');
    const result = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261019)`;
      return tx.staffAttendance.createMany({ data: teachers.map(teacher => ({ teacherId: teacher.id, date: day, status: AttendanceStatus.ABSENT, scheduleGroup: groups.get(teacher.id) })), skipDuplicates: true });
    });
    return { date: dateStr, absencesRecorded: result.count };
  }

  async getCalendar() {
    const [settings, holidays] = await Promise.all([this.settings(), this.prisma.schoolHoliday.findMany({ orderBy: { date: 'asc' } })]);
    return { settings, holidays, schedules: parseSchedules(settings.workSchedules), groups: SCHEDULE_GROUPS.map(key => ({ key, label: GROUP_LABELS[key] })) };
  }

  /** The direction's timetables (elementary, preschool, Quran circles). */
  async updateSchedules(input: { schedules?: unknown; reset?: boolean }) {
    let stored: string | null = null;
    if (!input?.reset) {
      try { stored = JSON.stringify(validateSchedules(input?.schedules)); } catch (error) { throw new BadRequestException((error as Error).message); }
    }
    await this.prisma.schoolCalendarSettings.upsert({ where: { id: 1 }, update: { workSchedules: stored }, create: { id: 1, workSchedules: stored } });
    return this.getCalendar();
  }

  /** Timetable of one staff member chosen by the direction (null: from his classes, or Quran circles for an oustaz). */
  async setStaffSchedule(userId: string, group: unknown) {
    const value = group === null || group === '' || group === undefined ? null : String(group);
    if (value !== null && !SCHEDULE_GROUPS.includes(value as ScheduleGroup)) throw new BadRequestException('Horaire invalide.');
    const user = await this.prisma.user.findFirst({ where: { AND: [{ id: userId }, clockingStaffWhere] }, select: { id: true } });
    if (!user) throw new NotFoundException('Membre du personnel introuvable.');
    await this.prisma.user.update({ where: { id: userId }, data: { workSchedule: value } });
    const resolved = (await scheduleGroups(this.prisma, [userId])).get(userId)!;
    return { id: userId, workSchedule: value, group: resolved, groupLabel: GROUP_LABELS[resolved] };
  }

  async updateCalendar(input: { restDays: number[]; startTime: string; timeZone: string }) {
    if (!Array.isArray(input?.restDays) || input.restDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input?.startTime || '')) {
      throw new BadRequestException('Jours de repos ou heure de début invalides.');
    }
    try { new Intl.DateTimeFormat('fr-FR', { timeZone: input.timeZone }); } catch { throw new BadRequestException('Fuseau horaire invalide.'); }
    return this.prisma.schoolCalendarSettings.upsert({
      where: { id: 1 },
      update: { restDays: [...new Set(input.restDays)].sort().join(','), startTime: input.startTime, timeZone: input.timeZone },
      create: { id: 1, restDays: [...new Set(input.restDays)].sort().join(','), startTime: input.startTime, timeZone: input.timeZone },
    });
  }

  async addHoliday(input: { date: string; name: string }) {
    const date = this.date(input?.date);
    const name = input?.name?.trim();
    if (!name || name.length > 120) throw new BadRequestException('Nom du jour férié invalide.');
    return this.prisma.schoolHoliday.upsert({ where: { date }, update: { name }, create: { date, name } });
  }

  async removeHoliday(id: string) {
    await this.prisma.schoolHoliday.delete({ where: { id } });
    return { deleted: true };
  }

  private safeTeacher(teacher: { id: string; firstName: string; lastName: string; email: string; role?: string | null; roles?: string[] | null }) {
    // An oustaz who does not also teach is shown as such in the roster.
    const oustaz = holdsRole(teacher, 'OUSTAZ') && !holdsRole(teacher, 'ENSEIGNANT');
    return { id: teacher.id, firstName: teacher.firstName, lastName: teacher.lastName, email: teacher.email, staffRole: oustaz ? 'OUSTAZ' : 'ENSEIGNANT' };
  }

  private summary(records: { status: AttendanceStatus; minutesLate: number }[]) {
    return {
      present: records.filter((record) => record.status === AttendanceStatus.PRESENT).length,
      late: records.filter((record) => record.status === AttendanceStatus.LATE).length,
      absent: records.filter((record) => record.status === AttendanceStatus.ABSENT).length,
      excused: records.filter((record) => record.status === AttendanceStatus.EXCUSED).length,
      minutesLate: records.reduce((sum, record) => sum + record.minutesLate, 0),
    };
  }
}
