import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const TEACHING_ROLES = ['ENSEIGNANT', 'OUSTAZ'];
const DAY_NAMES = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
/** Courses of the classes of the current school year. */
export const CURRENT_SLOTS: Prisma.TimetableSlotWhereInput = { OR: [{ classroom: { academicYear: { isCurrent: true } } }, { arabicClass: { academicYear: { isCurrent: true } } }] };

export type SlotInput = { classKind?: string; classId?: string; weekday?: number; start?: string; end?: string; subject?: string; teacherId?: string | null; room?: string | null; groupName?: string | null };
type SlotLike = { id?: string; weekday: number; start: string; end: string; groupName?: string | null };

/** Two courses of the same day overlap when one starts before the other ends. */
export const overlaps = (a: SlotLike, b: SlotLike) => a.weekday === b.weekday && a.start < b.end && b.start < a.end;

/**
 * Two courses of one class may be at the same time only for two different parts of the class (girls / boys…):
 * both name their group and the names differ.
 */
export const classClash = (a: SlotLike, b: SlotLike) => overlaps(a, b) && !(a.groupName && b.groupName && a.groupName.trim().toLowerCase() !== b.groupName.trim().toLowerCase());

/** Checks a course sent by the direction. */
export function normaliseSlot(input: SlotInput) {
  const weekday = Number(input?.weekday);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new BadRequestException('Jour invalide.');
  const start = String(input?.start || ''), end = String(input?.end || '');
  if (!TIME.test(start) || !TIME.test(end)) throw new BadRequestException('Heures invalides (HH:MM).');
  if (start >= end) throw new BadRequestException('L’heure de fin doit être après l’heure de début.');
  if (start < '06:00' || end > '21:00') throw new BadRequestException('Les cours se placent entre 06:00 et 21:00.');
  const subject = String(input?.subject || '').trim();
  if (!subject || subject.length > 80) throw new BadRequestException('Indiquez la matière (80 caractères au plus).');
  const room = String(input?.room ?? '').trim() || null, groupName = String(input?.groupName ?? '').trim() || null;
  if ((room?.length || 0) > 40 || (groupName?.length || 0) > 40) throw new BadRequestException('Salle ou groupe trop long (40 caractères au plus).');
  const teacherId = input?.teacherId ? String(input.teacherId) : null;
  return { weekday, start, end, subject, room, groupName, teacherId };
}

const fullName = (user?: { firstName: string; lastName: string } | null) => user ? `${user.firstName} ${user.lastName}`.trim() : null;
const SLOT_SELECT = {
  id: true, weekday: true, start: true, end: true, subject: true, room: true, groupName: true, teacherId: true, classroomId: true, arabicClassId: true, updatedByName: true,
  teacher: { select: { id: true, firstName: true, lastName: true } },
  classroom: { select: { id: true, name: true } }, arabicClass: { select: { id: true, name: true } },
} satisfies Prisma.TimetableSlotSelect;
const shape = (slot: Prisma.TimetableSlotGetPayload<{ select: typeof SLOT_SELECT }>) => ({
  id: slot.id, weekday: slot.weekday, start: slot.start, end: slot.end, subject: slot.subject, room: slot.room, groupName: slot.groupName, updatedByName: slot.updatedByName,
  teacherId: slot.teacherId, teacherName: fullName(slot.teacher),
  classKind: slot.classroomId ? 'FR' : 'AR', classId: slot.classroomId || slot.arabicClassId, className: slot.classroom?.name || slot.arabicClass?.name || '',
});
const order = (a: { weekday: number; start: string }, b: { weekday: number; start: string }) => ((a.weekday || 7) - (b.weekday || 7)) || a.start.localeCompare(b.start);
const minutesOf = (slot: { start: string; end: string }) => (Number(slot.end.slice(0, 2)) * 60 + Number(slot.end.slice(3))) - (Number(slot.start.slice(0, 2)) * 60 + Number(slot.start.slice(3)));

/**
 * Class timetables of the current year, French and Arabic classes (the direction places each course: day, hours, subject, teacher, room,
 * group) and each teacher's week read from them. A teacher is never placed in two classes at once; two groups
 * of one class (girls / boys…) may have a course at the same time.
 */
@Injectable()
export class TimetableService {
  constructor(private readonly prisma: PrismaService) {}

  private classWhere(kind: string, id: string): { classroomId?: string; arabicClassId?: string } {
    if (kind === 'FR' && id) return { classroomId: id };
    if (kind === 'AR' && id) return { arabicClassId: id };
    throw new BadRequestException('Classe invalide.');
  }

  /** Classes of the current year, the teachers and the subjects already used, for the forms. */
  async options() {
    const [classes, arabic, teachers, subjects, used] = await Promise.all([
      this.prisma.classroom.findMany({ where: { academicYear: { isCurrent: true } }, orderBy: [{ level: 'asc' }, { name: 'asc' }], select: { id: true, name: true, level: true } }),
      this.prisma.arabicClass.findMany({ where: { academicYear: { isCurrent: true } }, orderBy: [{ level: 'asc' }, { name: 'asc' }], select: { id: true, name: true, level: true } }),
      this.prisma.user.findMany({ where: { OR: [{ role: { in: TEACHING_ROLES as any } }, { roles: { hasSome: TEACHING_ROLES } }] }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], select: { id: true, firstName: true, lastName: true } }),
      this.prisma.subject.findMany({ select: { name: true }, orderBy: { name: 'asc' } }),
      this.prisma.timetableSlot.findMany({ where: CURRENT_SLOTS, select: { subject: true }, distinct: ['subject'] }),
    ]);
    return {
      classes: [...classes.map(c => ({ kind: 'FR', ...c })), ...arabic.map(c => ({ kind: 'AR', ...c }))],
      teachers: teachers.map(t => ({ id: t.id, name: fullName(t) })),
      subjects: [...new Set([...subjects.map(s => s.name), ...used.map(s => s.subject)])].sort((a, b) => a.localeCompare(b, 'fr')),
    };
  }

  async classTimetable(kind: string, id: string) {
    const slots = await this.prisma.timetableSlot.findMany({ where: this.classWhere(kind, id), select: SLOT_SELECT });
    return slots.map(shape).sort(order);
  }

  async teacherTimetable(userId: string) {
    const teacher = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, firstName: true, lastName: true } });
    if (!teacher) throw new NotFoundException('Enseignant introuvable.');
    const slots = (await this.prisma.timetableSlot.findMany({ where: { teacherId: userId, ...CURRENT_SLOTS }, select: SLOT_SELECT })).map(shape).sort(order);
    return { teacher: { id: teacher.id, name: fullName(teacher) }, slots, weeklyMinutes: slots.reduce((sum, s) => sum + minutesOf(s), 0), courses: slots.length };
  }

  async myTimetable(actor: ActingUser) {
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { id: true } });
    if (!user) throw new ForbiddenException('Compte introuvable.');
    return this.teacherTimetable(user.id);
  }

  /** The class must belong to the current year; the teacher must teach; no teacher in two places at once. */
  private async check(tx: Prisma.TransactionClient, classWhere: { classroomId?: string; arabicClassId?: string }, slot: ReturnType<typeof normaliseSlot>, ignoreId?: string) {
    const room = classWhere.classroomId
      ? await tx.classroom.findFirst({ where: { id: classWhere.classroomId, academicYear: { isCurrent: true } }, select: { name: true } })
      : await tx.arabicClass.findFirst({ where: { id: classWhere.arabicClassId, academicYear: { isCurrent: true } }, select: { name: true } });
    if (!room) throw new BadRequestException('Classe introuvable dans l’année en cours.');
    const others = ignoreId ? { id: { not: ignoreId } } : {};
    if (slot.teacherId) {
      const teacher = await tx.user.findUnique({ where: { id: slot.teacherId } });
      if (!teacher || !TEACHING_ROLES.some(role => teacher.role === role || teacher.roles.includes(role))) throw new BadRequestException('Choisissez un enseignant ou un oustaz.');
      const busy = (await tx.timetableSlot.findMany({ where: { teacherId: slot.teacherId, weekday: slot.weekday, ...CURRENT_SLOTS, ...others }, select: SLOT_SELECT }))
        .find(other => overlaps(slot, other));
      if (busy) throw new ConflictException(`${fullName(teacher)} a déjà cours le ${DAY_NAMES[busy.weekday].toLowerCase()} de ${busy.start} à ${busy.end} (${busy.classroom?.name || busy.arabicClass?.name}, ${busy.subject}).`);
    }
    const clash = (await tx.timetableSlot.findMany({ where: { ...classWhere, weekday: slot.weekday, ...others }, select: SLOT_SELECT }))
      .find(other => classClash(slot, other));
    if (clash) throw new ConflictException(`La classe a déjà ${clash.subject} de ${clash.start} à ${clash.end} ce jour-là. Pour deux groupes en même temps (filles / garçons…), indiquez un groupe différent sur chaque cours.`);
  }

  private audit(tx: Prisma.TransactionClient, action: string, id: string, author: ReturnType<typeof actorStamp>, details: object) {
    return tx.businessAudit.create({ data: { action, entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }

  async createSlot(input: SlotInput, actor: ActingUser) {
    const slot = normaliseSlot(input), classWhere = this.classWhere(String(input?.classKind || 'FR'), String(input?.classId || '')), author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      // One placement at a time: two courses written together cannot both slip past the checks.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261220)`;
      await this.check(tx, classWhere, slot);
      const created = shape(await tx.timetableSlot.create({ data: { ...classWhere, ...slot, updatedByName: author.name }, select: SLOT_SELECT }));
      await this.audit(tx, 'TIMETABLE_SLOT_CREATED', created.id, author, { className: created.className, day: DAY_NAMES[created.weekday], hours: `${created.start}-${created.end}`, subject: created.subject, teacher: created.teacherName });
      return created;
    });
  }

  async updateSlot(id: string, input: SlotInput, actor: ActingUser) {
    const slot = normaliseSlot(input), author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261220)`;
      const current = await tx.timetableSlot.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Cours introuvable.');
      await this.check(tx, current.classroomId ? { classroomId: current.classroomId } : { arabicClassId: current.arabicClassId! }, slot, id);
      const updated = shape(await tx.timetableSlot.update({ where: { id }, data: { ...slot, updatedByName: author.name }, select: SLOT_SELECT }));
      await this.audit(tx, 'TIMETABLE_SLOT_UPDATED', id, author, { className: updated.className, day: DAY_NAMES[updated.weekday], hours: `${updated.start}-${updated.end}`, subject: updated.subject, teacher: updated.teacherName });
      return updated;
    });
  }

  async deleteSlot(id: string, actor: ActingUser) {
    const author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      const slot = await tx.timetableSlot.findUnique({ where: { id }, select: SLOT_SELECT });
      if (!slot) throw new NotFoundException('Cours introuvable.');
      await tx.timetableSlot.delete({ where: { id } });
      await this.audit(tx, 'TIMETABLE_SLOT_DELETED', id, author, { className: slot.classroom?.name || slot.arabicClass?.name, day: DAY_NAMES[slot.weekday], hours: `${slot.start}-${slot.end}`, subject: slot.subject });
      return { deleted: true };
    });
  }
}
