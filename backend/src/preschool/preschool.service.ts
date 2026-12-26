import { pupilsTaughtBy, taughtBy, teacherEmails, teaches } from '../auth/teacher-scope';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { parentStudentScope } from '../auth/parent-scope';

// Preschool (petite, moyenne et grande section): pupils by section, people allowed to collect
// them, the daily notebook shared with the family, and health (allergies, infirmary visits).
export const SECTIONS: Record<string, string> = { PS: 'Petite section', MS: 'Moyenne section', GS: 'Grande section' };
export const MEALS = ['ALL', 'MOST', 'LITTLE', 'NOTHING'];
export const NAPS = ['YES', 'SHORT', 'NO'];
export const MOODS = ['HAPPY', 'CALM', 'TIRED', 'UPSET'];
const preschoolClass: Prisma.ClassroomWhereInput = { OR: [{ program: 'PRESCHOOL' }, { level: { in: Object.keys(SECTIONS) } }] };
const currentEnrollment = (classroom: Prisma.ClassroomWhereInput = {}, pupils: Prisma.EnrollmentWhereInput = {}): Prisma.EnrollmentListRelationFilter =>
  ({ some: { AND: [{ status: 'REGISTERED', academicYear: { isCurrent: true }, classroom: { AND: [preschoolClass, classroom] } }, pupils] } });

const text = (value: unknown, max: number, label: string, required = false) => {
  const result = String(value ?? '').trim();
  if (required && !result) throw new BadRequestException(`${label} est obligatoire.`);
  if (result.length > max) throw new BadRequestException(`${label} : ${max} caractères au maximum.`);
  return result || null;
};
const day = (value?: string) => {
  const result = value || new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const date = new Date(`${result}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== result) throw new BadRequestException('Date invalide.');
  return date;
};
const oneOf = (value: unknown, allowed: string[], label: string) => {
  if (value === undefined || value === null || value === '') return null;
  if (!allowed.includes(String(value))) throw new BadRequestException(`${label} : valeur invalide.`);
  return String(value);
};
const ageOf = (birth: Date, now = new Date()) => {
  let months = (now.getUTCFullYear() - birth.getUTCFullYear()) * 12 + now.getUTCMonth() - birth.getUTCMonth();
  if (now.getUTCDate() < birth.getUTCDate()) months--;
  return months < 0 ? '' : `${Math.floor(months / 12)} an${Math.floor(months / 12) > 1 ? 's' : ''}${months % 12 ? ` ${months % 12} mois` : ''}`;
};

@Injectable()
export class PreschoolService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active preschool pupils of the current year; a teacher (without other staff role) only sees his classes. */
  private scope(requester: any, classroomId?: string): Prisma.StudentWhereInput {
    const roles: string[] = requester?.roles || [];
    const teacherOnly = roles.includes('ENSEIGNANT') && !roles.some(role => ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE'].includes(role));
    const classroom: Prisma.ClassroomWhereInput = {};
    if (classroomId) classroom.id = String(classroomId);
    if (teacherOnly) {
      if (!requester?.email) throw new ForbiddenException('Aucune classe ne vous est affectée.');
      Object.assign(classroom, taughtBy(requester.email));
      // In a class shared by groups (girls / boys…), only the teacher's own group.
      return { status: 'ACTIVE', departure: { is: null }, enrollments: currentEnrollment(classroom, pupilsTaughtBy(requester.email)) };
    }
    return { status: 'ACTIVE', departure: { is: null }, enrollments: currentEnrollment(classroom) };
  }

  private async assertPupil(studentId: unknown, requester: any) {
    const student = await this.prisma.student.findFirst({ where: { AND: [{ id: String(studentId || '') }, this.scope(requester)] }, select: { id: true, firstName: true, lastName: true, parent: { select: { firstName: true, lastName: true, phone: true } } } });
    if (!student) throw new BadRequestException('Cet enfant n’est pas un élève actif du préscolaire (ou pas dans vos classes).');
    return student;
  }

  // ── Pupils by section ──────────────────────────────────────────────────────────

  async pupils(query: { classroomId?: string; section?: string }, requester: any) {
    if (query.section && !SECTIONS[query.section]) throw new BadRequestException('Section inconnue.');
    const where = this.scope(requester, query.classroomId);
    const students = await this.prisma.student.findMany({
      where, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true, matricule: true, firstName: true, lastName: true, gender: true, dateOfBirth: true, transportZone: true, eveningClasses: true, supplies: true, pharmacyKit: true, hairCare: true,
        allergies: true, medicalTreatment: true, healthNotes: true, bloodGroup: true, emergencyContactName: true, emergencyContactPhone: true,
        parent: { select: { firstName: true, lastName: true, phone: true, whatsappPhone: true } },
        enrollments: { where: { status: 'REGISTERED', academicYear: { isCurrent: true } }, select: { classroom: { select: { id: true, name: true, level: true, teacher: { select: { firstName: true, lastName: true } } } } } },
        pickupPersons: { where: { active: true }, select: { id: true } },
        invoices: { where: { type: 'TUITION', cancelledAt: null, balance: { gt: 0 } }, select: { balance: true } },
      },
    });
    const rows = students.map(student => {
      const classroom = student.enrollments[0]?.classroom;
      const level = classroom && SECTIONS[classroom.level] ? classroom.level : 'PS';
      return {
        id: student.id, matricule: student.matricule, firstName: student.firstName, lastName: student.lastName, gender: student.gender,
        dateOfBirth: student.dateOfBirth, age: ageOf(student.dateOfBirth), section: level, sectionLabel: SECTIONS[level],
        classroom: classroom ? { id: classroom.id, name: classroom.name, teacher: classroom.teacher ? `${classroom.teacher.firstName} ${classroom.teacher.lastName}`.trim() : null } : null,
        options: { transport: student.transportZone ? (student.transportZone === 1 ? 'aller-retour' : student.transportZone === 2 ? 'aller' : 'retour') : null, snack: student.eveningClasses, canteen: student.supplies, pharmacyKit: student.pharmacyKit, hairCare: student.hairCare },
        parent: student.parent ? { name: `${student.parent.firstName} ${student.parent.lastName}`.trim(), phone: student.parent.whatsappPhone || student.parent.phone } : null,
        health: { allergies: student.allergies, medicalTreatment: student.medicalTreatment, healthNotes: student.healthNotes, bloodGroup: student.bloodGroup, emergencyContactName: student.emergencyContactName, emergencyContactPhone: student.emergencyContactPhone },
        pickupPersons: student.pickupPersons.length,
        unpaidTuition: student.invoices.reduce((sum, invoice) => sum + invoice.balance, 0),
      };
    });
    const sectionRows = Object.entries(SECTIONS).map(([key, label]) => {
      const pupils = rows.filter(row => row.section === key);
      const classrooms = new Map<string, { id: string; name: string; count: number }>();
      pupils.forEach(row => { if (row.classroom) { const c = classrooms.get(row.classroom.id) || { id: row.classroom.id, name: row.classroom.name, count: 0 }; c.count++; classrooms.set(c.id, c); } });
      return { key, label, count: pupils.length, boys: pupils.filter(p => p.gender === 'MALE').length, girls: pupils.filter(p => p.gender === 'FEMALE').length, allergies: pupils.filter(p => p.health.allergies).length, classrooms: [...classrooms.values()] };
    });
    return { sections: sectionRows, pupils: query.section ? rows.filter(row => row.section === query.section) : rows };
  }

  // ── Authorised people and pick-up register ────────────────────────────────────

  async persons(studentId: string, requester: any) {
    await this.assertPupil(studentId, requester);
    return this.prisma.pickupPerson.findMany({ where: { studentId }, orderBy: [{ active: 'desc' }, { fullName: 'asc' }] });
  }

  async createPerson(body: any, requester: any) {
    const author = actorStamp(requester);
    const student = await this.assertPupil(body?.studentId, requester);
    return this.prisma.pickupPerson.create({ data: {
      studentId: student.id, fullName: text(body?.fullName, 120, 'Le nom', true)!, relation: text(body?.relation, 60, 'Le lien avec l’enfant', true)!,
      phone: text(body?.phone, 30, 'Le téléphone'), idNumber: text(body?.idNumber, 40, 'La pièce d’identité'), notes: text(body?.notes, 300, 'La note'), createdByName: author.name,
    } });
  }

  async updatePerson(id: string, body: any, requester: any) {
    const person = await this.prisma.pickupPerson.findUnique({ where: { id } });
    if (!person) throw new NotFoundException('Personne introuvable.');
    await this.assertPupil(person.studentId, requester);
    const data: Prisma.PickupPersonUpdateInput = {};
    if (body?.fullName !== undefined) data.fullName = text(body.fullName, 120, 'Le nom', true)!;
    if (body?.relation !== undefined) data.relation = text(body.relation, 60, 'Le lien avec l’enfant', true)!;
    if (body?.phone !== undefined) data.phone = text(body.phone, 30, 'Le téléphone');
    if (body?.idNumber !== undefined) data.idNumber = text(body.idNumber, 40, 'La pièce d’identité');
    if (body?.notes !== undefined) data.notes = text(body.notes, 300, 'La note');
    if (body?.active !== undefined) data.active = body.active === true;
    return this.prisma.pickupPerson.update({ where: { id }, data });
  }

  /** Departure board of a day: each child, who may collect them, and who did. */
  async board(date: string | undefined, classroomId: string | undefined, requester: any) {
    const start = day(date), end = new Date(start.getTime() + 24 * 3600 * 1000);
    const students = await this.prisma.student.findMany({
      where: this.scope(requester, classroomId), orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, parent: { select: { firstName: true, lastName: true, phone: true, relation: true } },
        enrollments: { where: { status: 'REGISTERED', academicYear: { isCurrent: true } }, select: { classroom: { select: { id: true, name: true } } } },
        pickupPersons: { where: { active: true }, orderBy: { fullName: 'asc' } },
        pickupLogs: { where: { pickedUpAt: { gte: start, lt: end } }, orderBy: { pickedUpAt: 'desc' } } },
    });
    return students.map(student => ({
      id: student.id, name: `${student.firstName} ${student.lastName}`, classroom: student.enrollments[0]?.classroom || null,
      parent: student.parent ? { name: `${student.parent.firstName} ${student.parent.lastName}`.trim(), phone: student.parent.phone, relation: student.parent.relation || 'Parent' } : null,
      persons: student.pickupPersons, logs: student.pickupLogs,
    }));
  }

  /** Records who collected the child. Someone not on the list needs a reason and is flagged. */
  async logPickup(body: any, requester: any) {
    const author = actorStamp(requester);
    const student = await this.assertPupil(body?.studentId, requester);
    let personName: string, relation: string | null, authorized: boolean, pickupPersonId: string | null = null;
    const note = text(body?.note, 300, 'La note');
    if (body?.pickupPersonId) {
      const person = await this.prisma.pickupPerson.findFirst({ where: { id: String(body.pickupPersonId), studentId: student.id, active: true } });
      if (!person) throw new BadRequestException('Cette personne n’est pas autorisée pour cet enfant.');
      personName = person.fullName; relation = person.relation; authorized = true; pickupPersonId = person.id;
    } else if (body?.parent === true) {
      if (!student.parent) throw new BadRequestException('Aucun parent sur la fiche de l’enfant.');
      personName = `${student.parent.firstName} ${student.parent.lastName}`.trim(); relation = 'Parent'; authorized = true;
    } else {
      personName = text(body?.personName, 120, 'Le nom de la personne', true)!; relation = text(body?.relation, 60, 'Le lien avec l’enfant'); authorized = false;
      if (!note) throw new BadRequestException('Personne non inscrite sur la liste : indiquez qui a donné l’accord (ex. appel de la maman).');
    }
    const log = await this.prisma.pickupLog.create({ data: { studentId: student.id, pickupPersonId, personName, relation, authorized, note, actorId: author.id, actorName: author.name } });
    if (!authorized) await this.prisma.businessAudit.create({ data: { action: 'PRESCHOOL_PICKUP_UNLISTED', entityId: log.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ student: `${student.firstName} ${student.lastName}`, personName, note }) } });
    return log;
  }

  // ── Daily notebook ────────────────────────────────────────────────────────────

  async diary(date: string | undefined, classroomId: string | undefined, requester: any) {
    const target = day(date);
    const students = await this.prisma.student.findMany({
      where: this.scope(requester, classroomId), orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, allergies: true, enrollments: { where: { status: 'REGISTERED', academicYear: { isCurrent: true } }, select: { classroom: { select: { id: true, name: true } } } },
        preschoolDiary: { where: { date: target } } },
    });
    return students.map(student => ({ id: student.id, name: `${student.firstName} ${student.lastName}`, allergies: student.allergies, classroom: student.enrollments[0]?.classroom || null, entry: student.preschoolDiary[0] || null }));
  }

  /** Saves the notebook of several children for a day; an emptied page is removed. */
  async saveDiary(body: any, requester: any) {
    const author = actorStamp(requester);
    const target = day(body?.date);
    const rows: any[] = Array.isArray(body?.entries) ? body.entries : [];
    if (!rows.length || rows.length > 80) throw new BadRequestException('Aucune page à enregistrer.');
    const allowed = new Set((await this.prisma.student.findMany({ where: { AND: [{ id: { in: rows.map(row => String(row?.studentId || '')) } }, this.scope(requester)] }, select: { id: true } })).map(row => row.id));
    const data = rows.map(row => {
      if (!allowed.has(String(row?.studentId))) throw new BadRequestException('Un des enfants n’est pas dans vos classes du préscolaire.');
      return { studentId: String(row.studentId), meal: oneOf(row.meal, MEALS, 'Repas'), nap: oneOf(row.nap, NAPS, 'Sieste'), mood: oneOf(row.mood, MOODS, 'Humeur'),
        activities: text(row.activities, 500, 'Les activités'), health: text(row.health, 300, 'La santé'), message: text(row.message, 500, 'Le message aux parents') };
    });
    let saved = 0, removed = 0;
    await this.prisma.$transaction(async tx => {
      for (const row of data) {
        const empty = !row.meal && !row.nap && !row.mood && !row.activities && !row.health && !row.message;
        if (empty) { removed += (await tx.preschoolDiary.deleteMany({ where: { studentId: row.studentId, date: target } })).count; continue; }
        await tx.preschoolDiary.upsert({ where: { studentId_date: { studentId: row.studentId, date: target } },
          create: { ...row, date: target, actorId: author.id, actorName: author.name }, update: { ...row, actorId: author.id, actorName: author.name } });
        saved++;
      }
    });
    return { saved, removed };
  }

  /** Parent portal: the notebook of the last weeks and the people allowed to collect each preschool child. */
  async forParent(requester: any) {
    const scope = await parentStudentScope(this.prisma, requester);
    const children = await this.prisma.student.findMany({
      where: { AND: [scope, { status: 'ACTIVE', enrollments: currentEnrollment() }] },
      select: { id: true, firstName: true, lastName: true,
        preschoolDiary: { orderBy: { date: 'desc' }, take: 30, select: { date: true, meal: true, nap: true, mood: true, activities: true, health: true, message: true, actorName: true } },
        pickupPersons: { where: { active: true }, select: { fullName: true, relation: true, phone: true } },
        pickupLogs: { orderBy: { pickedUpAt: 'desc' }, take: 10, select: { personName: true, relation: true, pickedUpAt: true } } },
    });
    return children.map(child => ({ id: child.id, name: `${child.firstName} ${child.lastName}`, diary: child.preschoolDiary, persons: child.pickupPersons, pickups: child.pickupLogs }));
  }

  // ── Health ────────────────────────────────────────────────────────────────────

  async updateHealthProfile(studentId: string, body: any, requester: any) {
    const author = actorStamp(requester);
    await this.assertPupil(studentId, requester);
    const data: Prisma.StudentUpdateInput = { updatedById: author.id, updatedByName: author.name };
    const fields: [keyof Prisma.StudentUpdateInput, number, string][] = [['allergies', 300, 'Les allergies'], ['medicalTreatment', 300, 'Le traitement'], ['healthNotes', 500, 'Les remarques de santé'], ['bloodGroup', 5, 'Le groupe sanguin'], ['emergencyContactName', 120, 'Le contact d’urgence'], ['emergencyContactPhone', 30, 'Le téléphone d’urgence']];
    for (const [key, max, label] of fields) if (body?.[key] !== undefined) (data as any)[key] = text(body[key], max, label);
    const student = await this.prisma.student.update({ where: { id: studentId }, data, select: { id: true, allergies: true, medicalTreatment: true, healthNotes: true, bloodGroup: true, emergencyContactName: true, emergencyContactPhone: true } });
    await this.prisma.businessAudit.create({ data: { action: 'PRESCHOOL_HEALTH_PROFILE_UPDATED', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(student) } });
    return student;
  }

  async healthLogs(studentId: string | undefined, requester: any) {
    const where: Prisma.PreschoolHealthLogWhereInput = { student: this.scope(requester) };
    if (studentId) where.studentId = String(studentId);
    return this.prisma.preschoolHealthLog.findMany({ where, orderBy: { occurredAt: 'desc' }, take: 200, include: { student: { select: { firstName: true, lastName: true } } } });
  }

  async createHealthLog(body: any, requester: any) {
    const author = actorStamp(requester);
    const student = await this.assertPupil(body?.studentId, requester);
    const occurredAt = body?.occurredAt ? new Date(String(body.occurredAt)) : new Date();
    if (!Number.isFinite(occurredAt.getTime())) throw new BadRequestException('Date invalide.');
    return this.prisma.preschoolHealthLog.create({ data: {
      studentId: student.id, occurredAt, reason: text(body?.reason, 300, 'Le motif', true)!, care: text(body?.care, 500, 'Les soins'),
      medication: text(body?.medication, 300, 'Les médicaments'), parentNotified: body?.parentNotified === true, actorId: author.id, actorName: author.name,
    } });
  }
}
