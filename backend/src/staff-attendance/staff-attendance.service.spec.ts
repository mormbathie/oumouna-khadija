import { BadRequestException } from '@nestjs/common';
import { AttendanceStatus, Role } from '@prisma/client';
import { StaffAttendanceService } from './staff-attendance.service';

describe('StaffAttendanceService', () => {
  const actor = { userId: 'controller-1', username: 'control', firstName: 'Awa', lastName: 'Sow', roles: ['CONTROLEUR_PRESENCE'] };
  const teacher = { id: 'teacher-1', firstName: 'Ali', lastName: 'Fall', email: 'ali@example.com', role: Role.ENSEIGNANT };
  // Every day, all day: the tests do not depend on the hour they run at.
  const allDay = (sessions: any[]) => Array.from({ length: 7 }, () => sessions);
  const settings = { timeZone: 'Africa/Dakar', startTime: '08:00', restDays: '',
    workSchedules: JSON.stringify({ ELEMENTARY: allDay([{ start: '00:00', end: '23:59' }]), PRESCHOOL: allDay([]), HALKHA: allDay([]) }) };
  const prisma = {
    staffQrCard: { findUnique: jest.fn() },
    schoolCalendarSettings: { upsert: jest.fn() },
    schoolHoliday: { findUnique: jest.fn() },
    staffAttendance: { findUnique: jest.fn(), upsert: jest.fn(), update: jest.fn() },
    academicYear: { findFirst: jest.fn().mockResolvedValue(null) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'teacher-1', role: 'ENSEIGNANT', roles: ['ENSEIGNANT'], workSchedule: null, classrooms: [{ program: 'ELEMENTARY', level: 'CP' }], coTaughtClasses: [] }]) },
  } as any;
  prisma.$executeRaw = jest.fn().mockResolvedValue(0);
  prisma.$transaction = (fn: any) => fn(prisma);
  const service = new StaffAttendanceService(prisma);
  const code = `ASSTAFF1:${'a'.repeat(48)}`;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.staffQrCard.findUnique.mockResolvedValue({ teacher });
    prisma.schoolCalendarSettings.upsert.mockResolvedValue(settings);
    prisma.schoolHoliday.findUnique.mockResolvedValue(null);
    prisma.staffAttendance.findUnique.mockResolvedValue(null);
    prisma.staffAttendance.upsert.mockImplementation(async ({ create }: any) => create);
  });

  it('records the authenticated controller on arrival', async () => {
    const result = await service.scan(code, actor);
    expect(result.event).toBe('arrival');
    expect(prisma.staffAttendance.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ teacherId: teacher.id, checkInById: actor.userId, checkInByName: 'Awa Sow' }),
    }));
  });

  it('records the authenticated controller on departure', async () => {
    prisma.staffAttendance.findUnique.mockResolvedValue({ id: 'attendance-1', checkInAt: new Date(Date.now()-3600000), checkOutAt: null, status: AttendanceStatus.PRESENT });
    prisma.staffAttendance.update.mockImplementation(async ({ data }: any) => data);
    const result = await service.scan(code, actor);
    expect(result.event).toBe('departure');
    expect(prisma.staffAttendance.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ checkOutById: actor.userId, checkOutByName: 'Awa Sow' }),
    }));
  });

  it('refuses a day without a session in the staff member\'s timetable', async () => {
    prisma.schoolCalendarSettings.upsert.mockResolvedValue({ ...settings, workSchedules: JSON.stringify({ ELEMENTARY: allDay([]), PRESCHOOL: allDay([]), HALKHA: allDay([]) }) });
    await expect(service.scan(code, actor)).rejects.toThrow(/Pas de séance aujourd’hui dans l’horaire Élémentaire/);
  });

  it('rejects a scan on a holiday', async () => {
    prisma.schoolHoliday.findUnique.mockResolvedValue({ name: 'Fête scolaire' });
    await expect(service.scan(code, actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.staffAttendance.upsert).not.toHaveBeenCalled();
  });

  describe('two sessions a day (elementary timetable)', () => {
    const school = { ...settings, workSchedules: null };
    const clock = (iso: string) => jest.useFakeTimers({ now: new Date(iso), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    beforeEach(() => {
      prisma.schoolCalendarSettings.upsert.mockResolvedValue(school);
      prisma.staffAttendance.update.mockImplementation(async ({ data }: any) => data);
      prisma.staffAttendance.upsert.mockImplementation(async (args: any) => args);
    });
    afterEach(() => jest.useRealTimers());

    it('counts the morning lateness from 8:30', async () => {
      clock('2026-12-21T08:42:00Z'); // Monday, Dakar = UTC
      const result: any = await service.scan(code, actor, 'arrival');
      expect(result.session.label).toBe('Matin');
      expect(result.attendance.create).toEqual(expect.objectContaining({ minutesLate: 12, status: AttendanceStatus.LATE, scheduleGroup: 'ELEMENTARY' }));
    });

    it('closes the morning at noon and counts the afternoon lateness from 14:30 on top', async () => {
      const morning = { id: 'a1', checkInAt: new Date('2026-12-21T08:42:00Z'), checkOutAt: null, minutesLate: 12, secondMinutesLate: 0, secondInAt: null, secondOutAt: null };
      prisma.staffAttendance.findUnique.mockResolvedValue(morning);
      clock('2026-12-21T12:03:00Z');
      const out: any = await service.scan(code, actor, 'departure');
      expect(out.session.label).toBe('Matin');
      expect(out.attendance).toEqual(expect.objectContaining({ checkOutAt: expect.any(Date) }));
      prisma.staffAttendance.findUnique.mockResolvedValue({ ...morning, checkOutAt: new Date('2026-12-21T12:03:00Z') });
      clock('2026-12-21T14:40:00Z');
      const back: any = await service.scan(code, actor);
      expect(back.event).toBe('arrival');
      expect(back.session.label).toBe('Après-midi');
      expect(back.attendance.update).toEqual(expect.objectContaining({ secondInAt: expect.any(Date), secondMinutesLate: 10, minutesLate: 22, status: AttendanceStatus.LATE }));
    });

    it('an afternoon arrival without a morning one counts the afternoon only', async () => {
      clock('2026-12-21T14:25:00Z');
      const result: any = await service.scan(code, actor, 'arrival');
      expect(result.attendance.create).toEqual(expect.objectContaining({ secondInAt: expect.any(Date), minutesLate: 0, status: AttendanceStatus.PRESENT }));
      expect(result.attendance.create.checkInAt).toBeUndefined();
    });

    it('a departure in the afternoon without an afternoon arrival closes the morning', async () => {
      prisma.staffAttendance.findUnique.mockResolvedValue({ id: 'a1', checkInAt: new Date('2026-12-21T08:30:00Z'), checkOutAt: null, minutesLate: 0, secondMinutesLate: 0, secondInAt: null, secondOutAt: null });
      clock('2026-12-21T16:00:00Z');
      const result: any = await service.scan(code, actor, 'departure');
      expect(result.session.label).toBe('Matin');
      expect(result.attendance).toEqual(expect.objectContaining({ checkOutAt: expect.any(Date) }));
    });

    it('refuses Saturday for an elementary teacher', async () => {
      clock('2026-12-26T09:00:00Z');
      await expect(service.scan(code, actor, 'arrival')).rejects.toThrow(/Pas de séance/);
    });
  });
});
