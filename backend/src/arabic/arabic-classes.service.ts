import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AttendanceStatus, Prisma, Term } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { placeInArabicGroup } from './arabic-class-groups.service';
import { frenchSubjectName, rankShown, schoolSettings, sortArabic } from '../settings/school-settings';
import { MAX_EXAM_NUMBER, classStatistics, computeReport, exAequoIds, examLabel, isComposition, parseExamType, round2 } from '../grades/grading';

export type ArabicClassInput = { name?: string; level?: string; teacherId?: string | null };
type Tx = Prisma.TransactionClient | PrismaService;

const TERMS: Term[] = ['TRIMESTRE_1', 'TRIMESTRE_2', 'TRIMESTRE_3'] as Term[];
const TERM_NAMES: Record<string, string> = { TRIMESTRE_1: '1er trimestre', TRIMESTRE_2: '2e trimestre', TRIMESTRE_3: '3e trimestre' };
const STATUSES = Object.values(AttendanceStatus) as string[];
const TEACHING_ROLES = ['ENSEIGNANT', 'OUSTAZ'];
const DIRECTION = ['ADMIN', 'DIRECTEUR'];
const teacherSelect = { id: true, firstName: true, lastName: true } as const;
const fullName = (user?: { firstName: string; lastName: string } | null) => user ? `${user.firstName} ${user.lastName}`.trim() : null;
const lockKey = (arabicClassId: string, academicYearId: string, term: Term) => `AR:${arabicClassId}:${academicYearId}:${term}`;
const sameEmail = (email: unknown) => ({ email: { equals: String(email || ''), mode: 'insensitive' as const } });

/**
 * Arabic classes (CI arabe, CP arabe…): their own level, teacher and pupils, independent of the French class and
 * never billed (fees and invoices stay on the French class). Their own roll call, Arabic subjects marked in the
 * Arabic class, and an Arabic report card ranked within the Arabic class; French and Arabic marks never mix.
 */
@Injectable()
export class ArabicClassesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Direction (admin, director) sees and manages every Arabic class; anyone else only the ones they teach. */
  static direction(requester: any) { return (requester?.roles || []).some((role: string) => DIRECTION.includes(role)); }

  private async currentYear() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true } });
    if (!year) throw new BadRequestException('Aucune année scolaire en cours.');
    return year;
  }

  /**
   * Who sees what in an Arabic class: the direction and the class's teacher see the whole class; the teacher of
   * a group (girls / boys…) only the pupils of their group(s) (`groupIds`); anyone else is refused.
   */
  async access(arabicClassId: string, requester: any) {
    const room = await this.prisma.arabicClass.findUnique({
      where: { id: String(arabicClassId || '') },
      include: { teacher: { select: { ...teacherSelect, email: true } }, groups: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, teacher: { select: { ...teacherSelect, email: true } } } } },
    });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    if (ArabicClassesService.direction(requester)) return { room, groupIds: null as string[] | null };
    const email = String(requester?.email || '').toLowerCase();
    if (email && String(room.teacher?.email || '').toLowerCase() === email) return { room, groupIds: null as string[] | null };
    const mine = room.groups.filter(group => email && String(group.teacher?.email || '').toLowerCase() === email).map(group => group.id);
    if (!mine.length) throw new ForbiddenException('Cette classe d’arabe ne vous est pas affectée.');
    return { room, groupIds: mine as string[] | null };
  }

  async assertCanTeach(arabicClassId: string, requester: any) {
    return (await this.access(arabicClassId, requester)).room;
  }

  /** The active pupils of the class a requester may see (their group only for a group's teacher). */
  private pupilWhere(arabicClassId: string, groupIds: string[] | null): Prisma.StudentWhereInput {
    return { arabicClassId, status: 'ACTIVE', ...(groupIds ? { arabicGroupId: { in: groupIds } } : {}) };
  }

  private audit(tx: Tx, action: string, entityId: string, actor: ActingUser, details: object) {
    const author = actorStamp(actor);
    return tx.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }

  // ── Classes and pupils ─────────────────────────────────────────────────────────────────────────────

  async list(requester: any) {
    const year = await this.currentYear();
    const where: Prisma.ArabicClassWhereInput = { academicYearId: year.id };
    if (!ArabicClassesService.direction(requester)) {
      if (!requester?.email) return [];
      where.OR = [{ teacher: { is: sameEmail(requester.email) } }, { groups: { some: { teacher: { is: sameEmail(requester.email) } } } }];
    }
    const rows = await this.prisma.arabicClass.findMany({
      where, orderBy: [{ level: 'asc' }, { name: 'asc' }],
      include: {
        teacher: { select: teacherSelect }, _count: { select: { students: { where: { status: 'ACTIVE' } } } },
        groups: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, teacher: { select: teacherSelect }, _count: { select: { students: { where: { status: 'ACTIVE' } } } } } },
      },
    });
    return rows.map(row => ({
      id: row.id, name: row.name, level: row.level, teacherId: row.teacherId, teacherName: fullName(row.teacher), pupils: row._count.students,
      groups: row.groups.map(group => ({ id: group.id, name: group.name, teacherName: fullName(group.teacher), pupils: group._count.students })),
    }));
  }

  /** Teachers and oustaz who can lead an Arabic class. */
  async teachers() {
    const rows = await this.prisma.user.findMany({ where: { OR: [{ role: { in: TEACHING_ROLES as any } }, { roles: { hasSome: TEACHING_ROLES } }] }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], select: teacherSelect });
    return rows.map(row => ({ id: row.id, name: fullName(row) }));
  }

  private async fields(data: ArabicClassInput, creating: boolean) {
    const update: { name?: string; level?: string; teacherId?: string | null } = {};
    if (creating || data.name !== undefined) {
      const name = String(data.name || '').trim().replace(/\s+/g, ' ');
      if (!name || name.length > 60) throw new BadRequestException('Le nom de la classe d’arabe est obligatoire (ex : CI arabe), 60 caractères au plus.');
      update.name = name;
    }
    if (creating || data.level !== undefined) {
      const level = String(data.level || '').trim().toUpperCase();
      if (!level || level.length > 20) throw new BadRequestException('Le niveau de la classe d’arabe est obligatoire (ex : CI).');
      update.level = level;
    }
    if (data.teacherId !== undefined) {
      if (data.teacherId) {
        const teacher = await this.prisma.user.findUnique({ where: { id: String(data.teacherId) }, select: { id: true, role: true, roles: true } });
        if (!teacher || !TEACHING_ROLES.some(role => teacher.role === role || teacher.roles.includes(role))) throw new BadRequestException('Choisissez un enseignant ou un oustaz.');
        update.teacherId = teacher.id;
      } else update.teacherId = null;
    }
    return update;
  }

  async create(data: ArabicClassInput, actor: ActingUser) {
    const year = await this.currentYear();
    const fields = await this.fields(data, true);
    if (await this.prisma.arabicClass.findFirst({ where: { academicYearId: year.id, name: { equals: fields.name, mode: 'insensitive' } } })) throw new BadRequestException(`La classe d’arabe « ${fields.name} » existe déjà.`);
    return this.prisma.$transaction(async tx => {
      const room = await tx.arabicClass.create({ data: { name: fields.name!, level: fields.level!, teacherId: fields.teacherId ?? null, academicYearId: year.id } });
      await this.audit(tx, 'ARABIC_CLASS_CREATED', room.id, actor, { name: room.name, level: room.level });
      return room;
    });
  }

  async update(id: string, data: ArabicClassInput, actor: ActingUser) {
    const room = await this.prisma.arabicClass.findUnique({ where: { id } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    const fields = await this.fields(data, false);
    if (fields.name && await this.prisma.arabicClass.findFirst({ where: { academicYearId: room.academicYearId, name: { equals: fields.name, mode: 'insensitive' }, NOT: { id } } })) throw new BadRequestException(`La classe d’arabe « ${fields.name} » existe déjà.`);
    return this.prisma.$transaction(async tx => {
      const updated = await tx.arabicClass.update({ where: { id }, data: fields });
      await this.audit(tx, 'ARABIC_CLASS_UPDATED', id, actor, { name: updated.name, level: updated.level, teacherId: updated.teacherId });
      return updated;
    });
  }

  /** Removes an Arabic class without marks: its pupils simply leave it. */
  async remove(id: string, actor: ActingUser) {
    const room = await this.prisma.arabicClass.findUnique({ where: { id }, include: { _count: { select: { grades: true, reportCards: true } } } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    if (room._count.grades || room._count.reportCards) throw new BadRequestException('Cette classe d’arabe a déjà des notes : elle ne peut pas être supprimée.');
    await this.prisma.$transaction(async tx => {
      await tx.student.updateMany({ where: { arabicClassId: id }, data: { arabicClassId: null, arabicGroupId: null } });
      await tx.arabicClass.delete({ where: { id } });
      await this.audit(tx, 'ARABIC_CLASS_DELETED', id, actor, { name: room.name });
    });
    return { deleted: true };
  }

  /** The class with its pupils and, for each, the French class they are enrolled in this year. */
  async get(id: string, requester: any) {
    const { room, groupIds } = await this.access(id, requester);
    const students = await this.prisma.student.findMany({
      where: this.pupilWhere(id, groupIds),
      select: {
        id: true, matricule: true, firstName: true, lastName: true, gender: true, arabicGroupId: true, arabicGroup: { select: { name: true } },
        enrollments: { where: { status: 'REGISTERED', academicYearId: room.academicYearId }, select: { classroom: { select: { name: true } } } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return {
      id: room.id, name: room.name, level: room.level, academicYearId: room.academicYearId, teacherId: room.teacherId, teacherName: fullName(room.teacher),
      groups: room.groups.filter(group => !groupIds || groupIds.includes(group.id)).map(group => ({ id: group.id, name: group.name, teacherName: fullName(group.teacher) })),
      groupOnly: Boolean(groupIds),
      students: students.map(({ enrollments, arabicGroup, ...student }) => ({ ...student, groupName: arabicGroup?.name || null, frenchClass: enrollments[0]?.classroom?.name || null })),
    };
  }

  /** Every pupil enrolled this year, with their French class and their Arabic class, to fill the Arabic classes. */
  async pupils() {
    const year = await this.currentYear();
    const enrollments = await this.prisma.enrollment.findMany({
      where: { academicYearId: year.id, status: 'REGISTERED', student: { status: 'ACTIVE' } },
      select: {
        classroom: { select: { name: true, level: true } },
        student: { select: { id: true, matricule: true, firstName: true, lastName: true, arabicClassId: true, arabicClass: { select: { name: true, academicYearId: true } } } },
      },
    });
    return enrollments
      .map(({ classroom, student }) => {
        const current = student.arabicClass?.academicYearId === year.id;
        return { id: student.id, matricule: student.matricule, firstName: student.firstName, lastName: student.lastName, frenchClass: classroom.name, frenchLevel: classroom.level,
          arabicClassId: current ? student.arabicClassId : null, arabicClass: current ? student.arabicClass!.name : null };
      })
      .sort((a, b) => a.frenchClass.localeCompare(b.frenchClass, 'fr') || a.lastName.localeCompare(b.lastName, 'fr') || a.firstName.localeCompare(b.firstName, 'fr'));
  }

  /**
   * Sets the pupils of an Arabic class: the pupils listed join it (leaving their former Arabic class), the others
   * leave it. Only pupils enrolled this year can be placed. Marks already given stay with the class they were given in.
   */
  async setStudents(id: string, studentIds: string[], actor: ActingUser) {
    const room = await this.prisma.arabicClass.findUnique({ where: { id } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    const ids = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(String).filter(Boolean))];
    if (ids.length > 300) throw new BadRequestException('300 élèves au plus par classe d’arabe.');
    const enrolled = await this.prisma.enrollment.count({ where: { studentId: { in: ids }, academicYearId: room.academicYearId, status: 'REGISTERED', student: { status: 'ACTIVE' } } });
    if (enrolled !== ids.length) throw new BadRequestException('Un des élèves choisis n’est pas inscrit cette année.');
    return this.prisma.$transaction(async tx => {
      const left = await tx.student.updateMany({ where: { arabicClassId: id, id: { notIn: ids } }, data: { arabicClassId: null, arabicGroupId: null } });
      const joined = await tx.student.updateMany({ where: { id: { in: ids }, OR: [{ arabicClassId: null }, { arabicClassId: { not: id } }] }, data: { arabicClassId: id } });
      // Each pupil joins the class's group of their sex (a group of their former Arabic class is dropped).
      for (const studentId of ids) await placeInArabicGroup(tx, studentId);
      await this.audit(tx, 'ARABIC_CLASS_PUPILS_SET', id, actor, { name: room.name, pupils: ids.length, joined: joined.count, left: left.count });
      return { count: ids.length, left: left.count, joined: joined.count };
    });
  }

  // ── Roll call ───────────────────────────────────────────────────────────────────────────────────────

  private schoolDay(dateStr?: string) {
    const value = dateStr || new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const day = new Date(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) throw new BadRequestException('La date fournie est invalide.');
    return day;
  }

  async attendanceSheet(id: string, dateStr: string | undefined, requester: any) {
    const room = await this.get(id, requester);
    const day = this.schoolDay(dateStr);
    const records = await this.prisma.arabicAttendance.findMany({ where: { arabicClassId: id, date: day } });
    const byStudent = new Map(records.map(row => [row.studentId, row]));
    return {
      arabicClass: { id: room.id, name: room.name }, date: day.toISOString().slice(0, 10),
      students: room.students.map(student => ({ ...student, status: byStudent.get(student.id)?.status || null, remarks: byStudent.get(student.id)?.remarks || null })),
    };
  }

  /** Kept apart from the French class's roll call: a pupil may miss one and not the other. */
  async saveAttendance(id: string, body: { date?: string; records?: { studentId: string; status: string; remarks?: string | null }[] }, actor: ActingUser & { email?: string; roles?: string[] }) {
    const { room, groupIds } = await this.access(id, actor);
    const day = this.schoolDay(body?.date);
    const records = Array.isArray(body?.records) ? body.records : [];
    if (!records.length) throw new BadRequestException('La feuille d’appel est vide.');
    if (records.some(row => !STATUSES.includes(String(row.status)))) throw new BadRequestException('Statut de présence invalide.');
    const ids = [...new Set(records.map(row => String(row.studentId)))];
    if (ids.length !== records.length) throw new BadRequestException('Un élève apparaît deux fois dans la feuille.');
    const members = await this.prisma.student.count({ where: { id: { in: ids }, ...this.pupilWhere(id, groupIds) } });
    if (members !== ids.length) throw new BadRequestException(groupIds ? 'La feuille contient un élève qui n’est pas dans votre groupe.' : 'La feuille contient un élève qui n’est pas dans cette classe d’arabe.');
    const author = actorStamp(actor);
    await this.prisma.$transaction(async tx => {
      for (const row of records) {
        const data = { status: row.status as AttendanceStatus, remarks: String(row.remarks ?? '').trim().slice(0, 300) || null, recordedByName: author.name };
        await tx.arabicAttendance.upsert({ where: { studentId_arabicClassId_date: { studentId: String(row.studentId), arabicClassId: id, date: day } }, update: data, create: { studentId: String(row.studentId), arabicClassId: id, date: day, ...data } });
      }
      const absent = records.filter(row => row.status === 'ABSENT').length;
      await this.audit(tx, 'ARABIC_ATTENDANCE_SAVED', id, actor, { name: room.name, date: day.toISOString().slice(0, 10), pupils: records.length, absent });
    });
    return this.attendanceSheet(id, day.toISOString().slice(0, 10), actor);
  }

  // ── Marks and report cards ──────────────────────────────────────────────────────────────────────────

  /** Arabic subjects (track AR) of the class's level, or of every level. */
  async subjects(id: string, requester: any) {
    const room = await this.assertCanTeach(id, requester);
    const [subjects, settings] = await Promise.all([this.prisma.subject.findMany({
      where: { track: 'AR', OR: [{ level: null }, { level: '' }, { level: { equals: room.level, mode: 'insensitive' } }] },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }), schoolSettings(this.prisma)]);
    // Islamic studies first (القرآن، العقيدة، الحديث…), in the order chosen by the direction.
    return sortArabic(subjects, subject => subject.name, settings.arabicOrder);
  }

  private async yearOf(id: string, academicYearId?: string) {
    if (academicYearId) return academicYearId;
    const room = await this.prisma.arabicClass.findUnique({ where: { id }, select: { academicYearId: true } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    return room.academicYearId;
  }

  private checkTerm(term: unknown): Term {
    if (!TERMS.includes(term as Term)) throw new BadRequestException('Trimestre invalide.');
    return term as Term;
  }

  private async assertUnlocked(db: Tx, id: string, academicYearId: string, term: Term) {
    const lock = await db.gradeLock.findUnique({ where: { key: lockKey(id, academicYearId, term) } });
    if (lock) throw new ForbiddenException(`Les notes du ${TERM_NAMES[term]} de cette classe d’arabe sont verrouillées (par ${lock.lockedByName}). Demandez à la direction de les déverrouiller.`);
  }

  async lockState(id: string, term: Term, requester: any) {
    await this.assertCanTeach(id, requester);
    const yearId = await this.yearOf(id);
    const lock = await this.prisma.gradeLock.findUnique({ where: { key: lockKey(id, yearId, this.checkTerm(term)) } });
    return { locked: Boolean(lock), lockedByName: lock?.lockedByName || null, lockedAt: lock?.lockedAt || null };
  }

  async setLock(id: string, term: Term, locked: boolean, actor: ActingUser) {
    const room = await this.assertCanTeach(id, actor);
    const yearId = room.academicYearId, key = lockKey(id, yearId, this.checkTerm(term)), author = actorStamp(actor);
    await this.prisma.$transaction(async tx => {
      if (locked) await tx.gradeLock.upsert({ where: { key }, update: {}, create: { key, track: 'AR', classroomId: null, academicYearId: yearId, term, lockedById: author.id, lockedByName: author.name } });
      else await tx.gradeLock.deleteMany({ where: { key } });
      await this.audit(tx, locked ? 'GRADES_LOCKED' : 'GRADES_UNLOCKED', id, actor, { arabicClass: room.name, term: TERM_NAMES[term] });
    });
    return this.lockState(id, term, actor);
  }

  /** The marks of one evaluation for the whole class (to fill the entry sheet) and the evaluations already entered. */
  async markSheet(id: string, query: { subjectId?: string; term?: string; examType?: string }, requester: any) {
    const { groupIds } = await this.access(id, requester);
    const term = this.checkTerm(query.term), yearId = await this.yearOf(id);
    const where: Prisma.ArabicGradeWhereInput = { arabicClassId: id, academicYearId: yearId, term, ...(query.subjectId ? { subjectId: String(query.subjectId) } : {}), ...(groupIds ? { student: { arabicGroupId: { in: groupIds } } } : {}) };
    const [marks, groups] = await Promise.all([
      query.examType ? this.prisma.arabicGrade.findMany({ where: { ...where, examType: String(query.examType).toUpperCase() }, select: { studentId: true, score: true, remarks: true } }) : Promise.resolve([]),
      this.prisma.arabicGrade.groupBy({ by: ['examType'], where, _count: { _all: true } }),
    ]);
    const order = (examType: string) => { const parsed = parseExamType(examType); return parsed ? ['COMPOSITION', 'DEVOIR', 'EXERCICE', 'INTERROGATION'].indexOf(parsed.kind) * 100 + parsed.number : 1000; };
    return {
      marks,
      evaluations: groups.map(row => ({ examType: row.examType, label: examLabel(row.examType), count: row._count._all, counts: isComposition(row.examType) })).sort((a, b) => order(a.examType) - order(b.examType)),
    };
  }

  /** Whole class at once for one evaluation: a filled box saves (or replaces) the mark, an emptied one deletes it. */
  async recordMarks(id: string, data: { subjectId?: string; term?: string; examType?: string; date?: string; grades?: { studentId: string; score: number | string | null; remarks?: string }[] }, actor: ActingUser & { email?: string; roles?: string[] }) {
    const { room, groupIds } = await this.access(id, actor);
    const term = this.checkTerm(data?.term);
    const examType = String(data?.examType ?? '').trim().toUpperCase();
    if (!parseExamType(examType)) throw new BadRequestException(`Type d’évaluation « ${data?.examType ?? ''} » inconnu : choisissez Composition, Devoir, Exercice ou Interrogation suivi d’un numéro de 1 à ${MAX_EXAM_NUMBER}.`);
    const subject = await this.prisma.subject.findUnique({ where: { id: String(data?.subjectId || '') } });
    if (!subject || subject.track !== 'AR') throw new BadRequestException('Choisissez une matière d’arabe.');
    if (subject.level && subject.level.trim().toUpperCase() !== room.level.trim().toUpperCase()) throw new BadRequestException(`La matière ${subject.name} est réservée au niveau ${subject.level}.`);
    if (!Array.isArray(data?.grades)) throw new BadRequestException('Liste des notes manquante.');
    const empty = (value: unknown) => value === null || value === undefined || String(value).trim() === '';
    const filled = data.grades.filter(row => !empty(row.score)).map(row => {
      const score = Number(String(row.score).replace(',', '.'));
      if (!Number.isFinite(score) || score < 0 || score > subject.maxScore) throw new BadRequestException(`Note ${row.score} hors du barème : ${subject.name} est notée sur ${subject.maxScore}.`);
      return { studentId: String(row.studentId), score, remarks: String(row.remarks ?? '').trim() || null };
    });
    const cleared = [...new Set(data.grades.filter(row => empty(row.score)).map(row => String(row.studentId)))];
    const ids = [...new Set([...filled.map(row => row.studentId), ...cleared])];
    if (new Set(filled.map(row => row.studentId)).size !== filled.length) throw new BadRequestException('Un élève apparaît deux fois dans la saisie.');
    const members = await this.prisma.student.count({ where: { id: { in: ids }, arabicClassId: id, ...(groupIds ? { arabicGroupId: { in: groupIds } } : {}) } });
    if (members !== ids.length) throw new BadRequestException(groupIds ? 'La saisie contient un élève qui n’est pas dans votre groupe.' : 'La saisie contient un élève qui n’est pas dans cette classe d’arabe.');
    const academicYearId = room.academicYearId, date = data.date ? new Date(data.date) : new Date();
    const evaluation = { arabicClassId: id, subjectId: subject.id, academicYearId, term, examType };
    const result = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`ARGRADE:${id}:${subject.id}:${academicYearId}:${term}:${examType}`}))`);
      await this.assertUnlocked(tx, id, academicYearId, term);
      let saved = 0;
      for (const row of filled) {
        const values = { score: row.score, maxScore: subject.maxScore, coefficient: subject.coefficient || 1, remarks: row.remarks, date };
        const existing = await tx.arabicGrade.findFirst({ where: { ...evaluation, studentId: row.studentId }, select: { id: true } });
        if (existing) await tx.arabicGrade.update({ where: { id: existing.id }, data: values });
        else await tx.arabicGrade.create({ data: { ...evaluation, studentId: row.studentId, ...values } });
        saved++;
      }
      const deleted = cleared.length ? (await tx.arabicGrade.deleteMany({ where: { ...evaluation, studentId: { in: cleared } } })).count : 0;
      // The direction is told (notification « Notes et bulletins »).
      if (saved + deleted) await this.audit(tx, 'GRADES_RECORDED', id, actor, { arabicClassId: id, className: room.name, subject: subject.name, exam: examLabel(examType), term: TERM_NAMES[term], saved, deleted });
      return { saved, deleted };
    });
    return { message: `${examLabel(examType)} — ${subject.name} (sur ${subject.maxScore}) : ${result.saved} note(s) enregistrée(s)${result.deleted ? `, ${result.deleted} supprimée(s)` : ''}.`, ...result };
  }

  private async computeFor(studentId: string, id: string, term: Term, academicYearId: string) {
    const grades = await this.prisma.arabicGrade.findMany({ where: { studentId, arabicClassId: id, term, academicYearId }, include: { subject: true } });
    const subjects = [...new Map(grades.map(grade => [grade.subjectId, grade.subject])).values()];
    return { grades, report: computeReport(grades, subjects) };
  }

  /** Report cards of every pupil of the class, ranked within the Arabic class. */
  async generateReportCards(id: string, termValue: string, actor: any) {
    await this.assertCanTeach(id, actor);
    const term = this.checkTerm(termValue), academicYearId = await this.yearOf(id);
    const pupils = await this.prisma.student.findMany({ where: { arabicClassId: id, status: 'ACTIVE' }, select: { id: true, arabicGroupId: true } });
    let made = 0;
    for (const pupil of pupils) {
      const { report } = await this.computeFor(pupil.id, id, term, academicYearId);
      const key = { studentId_arabicClassId_academicYearId_term: { studentId: pupil.id, arabicClassId: id, academicYearId, term } };
      if (!report) { await this.prisma.arabicReportCard.deleteMany({ where: { studentId: pupil.id, arabicClassId: id, academicYearId, term } }); continue; }
      const values = { overallAverage: report.overallAverage, totalScore: round2(report.totalScore), totalMaxScore: round2(report.totalMaxScore), totalCoeff: report.totalCoeff, appreciation: report.appreciation, generatedAt: new Date() };
      await this.prisma.arabicReportCard.upsert({ where: key, update: values, create: { studentId: pupil.id, arabicClassId: id, academicYearId, term, ...values } });
      made++;
    }
    // Pupils who left the class keep no card in it.
    await this.prisma.arabicReportCard.deleteMany({ where: { arabicClassId: id, academicYearId, term, studentId: { notIn: pupils.map(p => p.id) } } });
    // Ranked within each group when the class has groups (girls / boys…), else within the class.
    const cards = await this.prisma.arabicReportCard.findMany({ where: { arabicClassId: id, academicYearId, term } });
    const groupOf = new Map(pupils.map(pupil => [pupil.id, pupil.arabicGroupId || '']));
    const pools = new Map<string, typeof cards>();
    for (const card of cards) { const key = groupOf.get(card.studentId) || ''; pools.set(key, [...(pools.get(key) || []), card]); }
    const updates: Prisma.PrismaPromise<unknown>[] = [];
    for (const pool of pools.values()) {
      const stats = classStatistics(pool.map(card => ({ id: card.id, average: card.totalMaxScore ? ((card.totalScore || 0) / card.totalMaxScore) * 10 : card.overallAverage })));
      for (const card of pool) updates.push(this.prisma.arabicReportCard.update({ where: { id: card.id }, data: { rank: stats.ranks.get(card.id), classAverage: stats.classAverage, minAverage: stats.minAverage, maxAverage: stats.maxAverage } }));
    }
    await this.prisma.$transaction(updates);
    if (!made) throw new BadRequestException('Aucune composition saisie dans cette classe d’arabe ce trimestre : aucun bulletin ne peut être généré.');
    const missing = pupils.length - made;
    const room = await this.prisma.arabicClass.findUnique({ where: { id }, select: { name: true } });
    await this.audit(this.prisma as unknown as Tx, 'REPORT_CARDS_GENERATED', id, actor, { arabicClassId: id, className: room?.name, term: TERM_NAMES[term], count: made, withoutComposition: missing });
    return { message: `${made} bulletin(s) d’arabe généré(s)${missing ? ` ; ${missing} élève(s) sans composition` : ''}.`, count: made, withoutComposition: missing };
  }

  async reportCards(id: string, termValue: string, requester: any) {
    const { groupIds } = await this.access(id, requester);
    const term = this.checkTerm(termValue), academicYearId = await this.yearOf(id);
    const cards = await this.prisma.arabicReportCard.findMany({
      where: { arabicClassId: id, academicYearId, term, ...(groupIds ? { student: { arabicGroupId: { in: groupIds } } } : {}) },
      include: { student: { select: { id: true, firstName: true, lastName: true, matricule: true } }, academicYear: { select: { name: true } } },
      orderBy: [{ rank: 'asc' }],
    });
    const tied = await this.exAequo(id, term, academicYearId);
    return cards.map(card => ({ ...card, exAequo: tied.has(card.id) }));
  }

  /** Cards of the Arabic class and term that share their rank (within the class, or within each of its groups). */
  private async exAequo(id: string, term: Term, academicYearId: string) {
    const cards = await this.prisma.arabicReportCard.findMany({ where: { arabicClassId: id, academicYearId, term }, select: { id: true, rank: true, student: { select: { arabicGroupId: true } } } });
    return exAequoIds(cards.map(card => ({ id: card.id, rank: card.rank, pool: card.student.arabicGroupId || '' })));
  }

  /** One pupil's Arabic report card, in the shape of the French one (so it prints the same way). */
  async reportCardDetails(id: string, studentId: string, termValue: string, requester: any) {
    const { room, groupIds } = await this.access(id, requester);
    if (groupIds && !(await this.prisma.student.count({ where: { id: studentId, arabicClassId: id, arabicGroupId: { in: groupIds } } }))) throw new ForbiddenException('Cet élève n’est pas dans votre groupe.');
    const term = this.checkTerm(termValue), academicYearId = room.academicYearId;
    const card = await this.prisma.arabicReportCard.findUnique({
      where: { studentId_arabicClassId_academicYearId_term: { studentId, arabicClassId: id, academicYearId, term } },
      include: { student: { select: { id: true, firstName: true, lastName: true, matricule: true } }, academicYear: { select: { name: true } } },
    });
    if (!card) throw new NotFoundException('Bulletin d’arabe non encore généré pour cet élève.');
    const [{ grades, report }, settings] = await Promise.all([this.computeFor(studentId, id, term, academicYearId), schoolSettings(this.prisma)]);
    // French name next to the Arabic one, when the direction turned it on (Réglages de l'école).
    const subjectsByName = new Map(grades.map(grade => [grade.subject.name, grade.subject]));
    const french = (name: string) => settings.arabicShowFrench ? frenchSubjectName(name, (subjectsByName.get(name) as { nameFr?: string | null } | undefined)?.nameFr) : null;
    return {
      ...card, track: 'AR', rankShown: rankShown(card.rank, settings.rankShownUpTo), exAequo: (await this.exAequo(id, term, academicYearId)).has(card.id),
      classroom: { name: room.name, teacher: room.teacher ? { firstName: room.teacher.firstName, lastName: room.teacher.lastName } : null }, averageScale: 10,
      subjectBreakdown: sortArabic(report?.lines || [], line => line.subjectName, settings.arabicOrder).map(line => ({ subjectName: line.subjectName, subjectNameFr: french(line.subjectName), domain: line.domain, maxScore: line.maxScore, coefficient: line.coefficient, score: line.score, compositions: line.compositions, appreciation: line.appreciation })),
      otherEvaluations: grades.filter(grade => !isComposition(grade.examType))
        .sort((a, b) => (a.subject.sortOrder - b.subject.sortOrder) || a.subject.name.localeCompare(b.subject.name, 'fr') || a.examType.localeCompare(b.examType, 'fr', { numeric: true }))
        .map(grade => ({ subjectName: grade.subject.name, subjectNameFr: french(grade.subject.name), examType: grade.examType, label: examLabel(grade.examType), score: grade.score, maxScore: grade.maxScore })),
    };
  }
}
