import { DEFAULT_SETTINGS, dueReports, lastSchoolDayOfMonth, localNow, parseSettings, SchoolCalendar } from './report-schedule';

// December 2026: the 1st is a Tuesday. Saturday (6) and Sunday (0) are off.
const calendar: SchoolCalendar = { restDays: [0, 6], holidays: new Set(['2026-12-25', '2026-12-31']), yearStart: '2026-10-01', yearEnd: '2027-07-31' };
const settings = { ...DEFAULT_SETTINGS };
const at = (date: string, time: string) => ({ date, minutes: Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) });

describe('director report schedule', () => {
  it('sends the daily report from 17:00 on a school day only', () => {
    expect(dueReports(at('2026-12-10', '16:59'), settings, calendar)).toEqual([]);
    expect(dueReports(at('2026-12-10', '17:00'), settings, calendar)).toEqual([{ kind: 'DAILY', periodKey: '2026-12-10' }]);
    expect(dueReports(at('2026-12-12', '17:30'), settings, calendar)).toEqual([]); // Saturday
    expect(dueReports(at('2026-12-25', '17:30'), settings, calendar)).toEqual([]); // holiday
    expect(dueReports(at('2027-08-02', '17:30'), settings, calendar)).toEqual([]); // after the school year
  });

  it('sends the monthly report on the last school day of the month', () => {
    // The 31st is a holiday: the 30th (Wednesday) is the last school day.
    expect(lastSchoolDayOfMonth('2026-12-03', calendar)).toBe('2026-12-30');
    expect(dueReports(at('2026-12-30', '17:05'), settings, calendar)).toEqual([{ kind: 'DAILY', periodKey: '2026-12-30' }, { kind: 'MONTHLY', periodKey: '2026-12' }]);
    expect(dueReports(at('2026-12-29', '17:05'), settings, calendar).map(row => row.kind)).toEqual(['DAILY']);
  });

  it('catches up a missed monthly report on the first school day of the next month', () => {
    // 1 January 2027 is a Friday.
    expect(dueReports(at('2027-01-01', '17:05'), settings, calendar)).toEqual([{ kind: 'DAILY', periodKey: '2027-01-01' }, { kind: 'MONTHLY', periodKey: '2026-12' }]);
    // October is the first month of the school year: nothing for September.
    expect(dueReports(at('2026-10-01', '17:05'), settings, calendar)).toEqual([{ kind: 'DAILY', periodKey: '2026-10-01' }]);
  });

  it('respects the switches and the sending time', () => {
    expect(dueReports(at('2026-12-30', '17:05'), { ...settings, daily: false }, calendar)).toEqual([{ kind: 'MONTHLY', periodKey: '2026-12' }]);
    expect(dueReports(at('2026-12-10', '17:05'), { ...settings, time: '18:00' }, calendar)).toEqual([]);
  });

  it('reads stored settings leniently', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings(JSON.stringify({ daily: false, time: '25:00', roles: ['PARENT', 'COMPTABLE'], extraEmails: ['a@b.sn', 'bad'] })))
      .toEqual({ daily: false, monthly: true, time: '17:00', roles: ['COMPTABLE'], extraEmails: ['a@b.sn'] });
  });

  it('gives the local date and time of the school', () => {
    expect(localNow(new Date('2026-12-10T17:03:00Z'), 'Africa/Dakar')).toEqual({ date: '2026-12-10', minutes: 17 * 60 + 3 });
  });
});
