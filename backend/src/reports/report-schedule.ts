// When the director's reports are due. Pure functions: the service gives them the calendar it read.

export type ReportSettings = {
  daily: boolean;
  monthly: boolean;
  /** HH:MM, school time zone. */
  time: string;
  /** Application roles whose accounts receive the reports. */
  roles: string[];
  /** Other addresses that receive the e-mail only. */
  extraEmails: string[];
};

export const REPORT_ROLES = ['DIRECTEUR', 'ADMIN', 'COMPTABLE'] as const;
export const DEFAULT_SETTINGS: ReportSettings = { daily: true, monthly: true, time: '17:00', roles: ['DIRECTEUR'], extraEmails: [] };
export const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Stored settings read leniently: anything unknown falls back to the defaults. */
export function parseSettings(raw?: string | null): ReportSettings {
  let value: any = {};
  try { value = raw ? JSON.parse(raw) : {}; } catch { value = {}; }
  if (!value || typeof value !== 'object') value = {};
  return {
    daily: typeof value.daily === 'boolean' ? value.daily : DEFAULT_SETTINGS.daily,
    monthly: typeof value.monthly === 'boolean' ? value.monthly : DEFAULT_SETTINGS.monthly,
    time: typeof value.time === 'string' && TIME.test(value.time) ? value.time : DEFAULT_SETTINGS.time,
    roles: Array.isArray(value.roles) ? value.roles.filter((role: unknown) => REPORT_ROLES.includes(role as any)) : [...DEFAULT_SETTINGS.roles],
    extraEmails: Array.isArray(value.extraEmails) ? value.extraEmails.filter((email: unknown) => typeof email === 'string' && EMAIL.test(email)) : [],
  };
}

/** Local date (YYYY-MM-DD) and minutes since midnight in the school's time zone. */
export function localNow(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { date: `${values.year}-${values.month}-${values.day}`, minutes: Number(values.hour) * 60 + Number(values.minute) };
}

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export type SchoolCalendar = {
  /** Week days off (0 = Sunday). */
  restDays: number[];
  /** Holidays and closed days, YYYY-MM-DD. */
  holidays: Set<string>;
  /** Current school year, YYYY-MM-DD. */
  yearStart: string;
  yearEnd: string;
};

const weekDay = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const addDays = (day: string, count: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + count * 86400000).toISOString().slice(0, 10);

export function isSchoolDay(day: string, calendar: SchoolCalendar) {
  return day >= calendar.yearStart && day <= calendar.yearEnd && !calendar.restDays.includes(weekDay(day)) && !calendar.holidays.has(day);
}

/** Last school day of the month of `day`, or null when the month has none. */
export function lastSchoolDayOfMonth(day: string, calendar: SchoolCalendar) {
  const month = day.slice(0, 7);
  let last: string | null = null;
  for (let current = `${month}-01`; current.slice(0, 7) === month; current = addDays(current, 1)) if (isSchoolDay(current, calendar)) last = current;
  return last;
}

/** First school day of the month of `day`, or null. */
export function firstSchoolDayOfMonth(day: string, calendar: SchoolCalendar) {
  const month = day.slice(0, 7);
  for (let current = `${month}-01`; current.slice(0, 7) === month; current = addDays(current, 1)) if (isSchoolDay(current, calendar)) return current;
  return null;
}

export const previousMonth = (month: string) => {
  const [year, m] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, m - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

/**
 * Reports due at this moment (the caller skips those already produced):
 * - the daily report of today, from the sending time on a school day;
 * - the monthly report, from the sending time on the last school day of the month;
 *   if that moment was missed (server stopped), on the first school day of the next month.
 */
export function dueReports(now: { date: string; minutes: number }, settings: ReportSettings, calendar: SchoolCalendar) {
  const due: { kind: 'DAILY' | 'MONTHLY'; periodKey: string }[] = [];
  if (now.minutes < minutesOf(settings.time) || !isSchoolDay(now.date, calendar)) return due;
  if (settings.daily) due.push({ kind: 'DAILY', periodKey: now.date });
  if (settings.monthly) {
    if (lastSchoolDayOfMonth(now.date, calendar) === now.date) due.push({ kind: 'MONTHLY', periodKey: now.date.slice(0, 7) });
    else if (firstSchoolDayOfMonth(now.date, calendar) === now.date) {
      const missed = previousMonth(now.date.slice(0, 7));
      if (lastSchoolDayOfMonth(`${missed}-01`, calendar)) due.push({ kind: 'MONTHLY', periodKey: missed });
    }
  }
  return due;
}
