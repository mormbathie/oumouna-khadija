import { DEFAULT_SCHEDULES, daySessions, parseSchedules, scheduleGroups, sessionIndex, validateSchedules } from './work-schedule';

describe('work schedules', () => {
  const at = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

  it('holds the school timetable', () => {
    // Elementary: Monday to Friday, 8:30–12:00 and 14:30–17:15.
    expect(daySessions(DEFAULT_SCHEDULES, 'ELEMENTARY', 1)).toEqual([
      { start: '08:30', end: '12:00', index: 0, label: 'Matin' }, { start: '14:30', end: '17:15', index: 1, label: 'Après-midi' }]);
    expect(daySessions(DEFAULT_SCHEDULES, 'ELEMENTARY', 6)).toEqual([]);
    expect(daySessions(DEFAULT_SCHEDULES, 'ELEMENTARY', 0)).toEqual([]);
    // Preschool: Monday to Thursday 7:45–16:15, Friday until 13:15, nothing on Saturday.
    expect(daySessions(DEFAULT_SCHEDULES, 'PRESCHOOL', 4)).toEqual([{ start: '07:45', end: '16:15', index: 0, label: 'Journée' }]);
    expect(daySessions(DEFAULT_SCHEDULES, 'PRESCHOOL', 5)).toEqual([{ start: '07:45', end: '13:15', index: 0, label: 'Journée' }]);
    expect(daySessions(DEFAULT_SCHEDULES, 'PRESCHOOL', 6)).toEqual([]);
    // Quran circles: every day but Saturday 5:15–8:35 and 18:15–21:20, Saturday 6:30–9:00.
    for (const day of [0, 1, 2, 3, 4, 5]) expect(daySessions(DEFAULT_SCHEDULES, 'HALKHA', day).map(s => `${s.label} ${s.start}-${s.end}`)).toEqual(['Matin 05:15-08:35', 'Soir 18:15-21:20']);
    expect(daySessions(DEFAULT_SCHEDULES, 'HALKHA', 6)).toEqual([{ start: '06:30', end: '09:00', index: 0, label: 'Journée' }]);
  });

  it('finds the session of a punch', () => {
    const elementary = DEFAULT_SCHEDULES.ELEMENTARY[1];
    expect(sessionIndex(elementary, at('08:40'), 'arrival')).toBe(0);
    expect(sessionIndex(elementary, at('12:05'), 'departure')).toBe(0);
    expect(sessionIndex(elementary, at('12:30'), 'arrival')).toBe(1);
    expect(sessionIndex(elementary, at('14:35'), 'arrival')).toBe(1);
    expect(sessionIndex(elementary, at('17:20'), 'departure')).toBe(1);
    const halkha = DEFAULT_SCHEDULES.HALKHA[2];
    expect(sessionIndex(halkha, at('08:40'), 'departure')).toBe(0);
    expect(sessionIndex(halkha, at('18:20'), 'arrival')).toBe(1);
    expect(sessionIndex(DEFAULT_SCHEDULES.PRESCHOOL[1], at('16:30'), 'departure')).toBe(0);
  });

  it('checks a timetable sent by the direction', () => {
    expect(validateSchedules(DEFAULT_SCHEDULES)).toEqual(DEFAULT_SCHEDULES);
    expect(() => validateSchedules({ ...DEFAULT_SCHEDULES, HALKHA: [] })).toThrow(/7 jours/);
    const bad = (sessions: any[]) => ({ ...DEFAULT_SCHEDULES, PRESCHOOL: Array.from({ length: 7 }, () => sessions) });
    expect(() => validateSchedules(bad([{ start: '9:00', end: '10:00' }]))).toThrow(/heure invalide/);
    expect(() => validateSchedules(bad([{ start: '10:00', end: '09:00' }]))).toThrow(/la fin doit être après le début/);
    expect(() => validateSchedules(bad([{ start: '08:00', end: '12:00' }, { start: '11:00', end: '13:00' }]))).toThrow(/deuxième séance/);
    expect(() => validateSchedules(bad([{ start: '08:00', end: '09:00' }, { start: '10:00', end: '11:00' }, { start: '12:00', end: '13:00' }]))).toThrow(/deux séances au plus/);
    expect(parseSchedules('not json')).toBe(DEFAULT_SCHEDULES);
    expect(parseSchedules(null)).toBe(DEFAULT_SCHEDULES);
  });

  it('gives each staff member a timetable', async () => {
    const db: any = {
      academicYear: { findFirst: jest.fn().mockResolvedValue({ id: 'y' }) },
      user: { findMany: jest.fn().mockResolvedValue([
        { id: 'a', role: 'ENSEIGNANT', roles: [], workSchedule: null, classrooms: [{ program: 'ELEMENTARY', level: 'CE1' }], coTaughtClasses: [] },
        { id: 'b', role: 'ENSEIGNANT', roles: [], workSchedule: null, classrooms: [], coTaughtClasses: [{ classroom: { program: null, level: 'Petite section' } }] },
        { id: 'c', role: 'OUSTAZ', roles: ['OUSTAZ'], workSchedule: null, classrooms: [], coTaughtClasses: [] },
        { id: 'd', role: 'ENSEIGNANT', roles: ['ENSEIGNANT', 'OUSTAZ'], workSchedule: 'HALKHA', classrooms: [{ program: 'ELEMENTARY', level: 'CP' }], coTaughtClasses: [] },
        { id: 'e', role: 'ENSEIGNANT', roles: [], workSchedule: null, classrooms: [], coTaughtClasses: [] },
      ]) },
    };
    const groups = await scheduleGroups(db, ['a', 'b', 'c', 'd', 'e']);
    expect(Object.fromEntries(groups)).toEqual({ a: 'ELEMENTARY', b: 'PRESCHOOL', c: 'HALKHA', d: 'HALKHA', e: 'ELEMENTARY' });
  });
});
