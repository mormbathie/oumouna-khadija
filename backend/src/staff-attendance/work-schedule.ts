import { Prisma } from '@prisma/client';
import { holdsRole } from '../auth/teacher-scope';

// Working hours of the staff who clock in. Three timetables (elementary, preschool, Quran circles),
// each with, for every day of the week (0 = Sunday … 6 = Saturday), no session (day off), one session
// or two sessions (morning and afternoon / evening). Each session is clocked on its own: arrival
// (lateness counted from the session's start) and departure.

export const SCHEDULE_GROUPS = ['ELEMENTARY', 'PRESCHOOL', 'HALKHA'] as const;
export type ScheduleGroup = typeof SCHEDULE_GROUPS[number];
export type Session = { start: string; end: string };
export type WeekSchedule = Session[][];
export type Schedules = Record<ScheduleGroup, WeekSchedule>;

export const GROUP_LABELS: Record<ScheduleGroup, string> = { ELEMENTARY: 'Élémentaire', PRESCHOOL: 'Préscolaire', HALKHA: 'Halkha' };

const week = (byDay: Record<number, Session[]>): WeekSchedule => Array.from({ length: 7 }, (_, day) => byDay[day] || []);
const elementary = [{ start: '08:30', end: '12:00' }, { start: '14:30', end: '17:15' }];
const preschool = [{ start: '07:45', end: '16:15' }];
const halkha = [{ start: '05:15', end: '08:35' }, { start: '18:15', end: '21:20' }];

/** The school's timetable (December 2026). */
export const DEFAULT_SCHEDULES: Schedules = {
  // Monday to Friday, 8:30–12:00 and 14:30–17:15.
  ELEMENTARY: week({ 1: elementary, 2: elementary, 3: elementary, 4: elementary, 5: elementary }),
  // Monday to Thursday 7:45–16:15, Friday until 13:15.
  PRESCHOOL: week({ 1: preschool, 2: preschool, 3: preschool, 4: preschool, 5: [{ start: '07:45', end: '13:15' }] }),
  // Every day but Saturday 5:15–8:35 and 18:15–21:20, Saturday 6:30–9:00.
  HALKHA: week({ 0: halkha, 1: halkha, 2: halkha, 3: halkha, 4: halkha, 5: halkha, 6: [{ start: '06:30', end: '09:00' }] }),
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Checks a timetable sent by the direction; returns it cleaned, or throws a French message. */
export function validateSchedules(input: unknown): Schedules {
  if (!input || typeof input !== 'object') throw new Error('Horaires invalides.');
  const result = {} as Schedules;
  for (const group of SCHEDULE_GROUPS) {
    const days = (input as any)[group];
    if (!Array.isArray(days) || days.length !== 7) throw new Error(`Horaires ${GROUP_LABELS[group]} : il faut les 7 jours de la semaine.`);
    result[group] = days.map((sessions: unknown, day: number) => {
      if (!Array.isArray(sessions) || sessions.length > 2) throw new Error(`Horaires ${GROUP_LABELS[group]} : deux séances au plus par jour.`);
      const clean = sessions.map((session: any) => {
        if (!TIME.test(session?.start || '') || !TIME.test(session?.end || '')) throw new Error(`Horaires ${GROUP_LABELS[group]} : heure invalide (HH:MM).`);
        if (toMinutes(session.end) <= toMinutes(session.start)) throw new Error(`Horaires ${GROUP_LABELS[group]} (${DAY_NAMES[day]}) : la fin doit être après le début.`);
        return { start: session.start, end: session.end };
      });
      if (clean.length === 2 && toMinutes(clean[1].start) < toMinutes(clean[0].end)) throw new Error(`Horaires ${GROUP_LABELS[group]} (${DAY_NAMES[day]}) : la deuxième séance doit commencer après la fin de la première.`);
      return clean;
    });
  }
  return result;
}

/** The stored timetable, or the school's default one when nothing (or something unreadable) is stored. */
export function parseSchedules(stored?: string | null): Schedules {
  if (!stored) return DEFAULT_SCHEDULES;
  try { return validateSchedules(JSON.parse(stored)); } catch { return DEFAULT_SCHEDULES; }
}

export const DAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

/** Name of a session: "Journée" alone, otherwise morning and afternoon (or evening for the Quran circles). */
export function sessionLabel(group: ScheduleGroup, count: number, index: number) {
  if (count < 2) return 'Journée';
  return index === 0 ? 'Matin' : group === 'HALKHA' ? 'Soir' : 'Après-midi';
}

/**
 * Which session a punch belongs to, at minute `now` of the day. An arrival after the end of the
 * first session is for the second one. A departure belongs to the first session until halfway
 * between the two sessions.
 */
export function sessionIndex(sessions: Session[], now: number, intent: 'arrival' | 'departure') {
  if (sessions.length < 2) return 0;
  const end = toMinutes(sessions[0].end), next = toMinutes(sessions[1].start);
  return now >= (intent === 'arrival' ? end : (end + next) / 2) ? 1 : 0;
}

const PRESCHOOL = /(PRESCOL|MATERNEL|PETITE|MOYENNE|GRANDE|\bPS\b|\bMS\b|\bGS\b)/;
const isPreschool = (room: { program: string | null; level: string }) => room.program === 'PRESCHOOL' || PRESCHOOL.test(`${room.program || ''} ${room.level}`.toUpperCase());

type Client = Prisma.TransactionClient | { user: Prisma.TransactionClient['user']; academicYear: Prisma.TransactionClient['academicYear'] };

/**
 * Timetable of each staff member: the one the direction chose for him, otherwise his classes of the
 * current year (an elementary class wins), otherwise the Quran circles for an oustaz, otherwise elementary.
 */
export async function scheduleGroups(db: Client, userIds: string[]) {
  const year = await db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
  const users = await db.user.findMany({ where: { id: { in: userIds } }, select: {
    id: true, role: true, roles: true, workSchedule: true,
    classrooms: { where: year ? { academicYearId: year.id } : undefined, select: { program: true, level: true } },
    coTaughtClasses: { where: year ? { classroom: { academicYearId: year.id } } : undefined, select: { classroom: { select: { program: true, level: true } } } },
  } });
  const groups = new Map<string, ScheduleGroup>();
  for (const user of users) {
    if (SCHEDULE_GROUPS.includes(user.workSchedule as ScheduleGroup)) { groups.set(user.id, user.workSchedule as ScheduleGroup); continue; }
    const rooms = [...user.classrooms, ...user.coTaughtClasses.map(row => row.classroom)];
    if (rooms.some(room => !isPreschool(room))) groups.set(user.id, 'ELEMENTARY');
    else if (rooms.length) groups.set(user.id, 'PRESCHOOL');
    else groups.set(user.id, holdsRole(user, 'OUSTAZ') ? 'HALKHA' : 'ELEMENTARY');
  }
  for (const id of userIds) if (!groups.has(id)) groups.set(id, 'ELEMENTARY');
  return groups;
}

/** A day's sessions for a timetable, with their names. */
export function daySessions(schedules: Schedules, group: ScheduleGroup, weekday: number) {
  const sessions = schedules[group][weekday] || [];
  return sessions.map((session, index) => ({ ...session, index, label: sessionLabel(group, sessions.length, index) }));
}
