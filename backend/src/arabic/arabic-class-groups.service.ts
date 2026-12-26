import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import type { GroupInput } from '../classes/class-groups.service';

type Tx = Prisma.TransactionClient | PrismaService;
const GENDERS = ['FEMALE', 'MALE'];
const GENDER_NAMES: Record<string, string> = { FEMALE: 'Filles', MALE: 'Garçons' };
const TEACHING_ROLES = ['ENSEIGNANT', 'OUSTAZ'];

/**
 * Keeps a pupil's Arabic group consistent with their Arabic class: a group of another class is dropped, and
 * a pupil without a group joins the class's group of their sex, if there is one.
 */
export async function placeInArabicGroup(tx: Tx, studentId: string) {
  const student = await tx.student.findUnique({ where: { id: studentId }, select: { arabicClassId: true, gender: true, arabicGroup: { select: { arabicClassId: true } } } });
  if (!student) return;
  if (!student.arabicClassId) {
    if (student.arabicGroup) await tx.student.update({ where: { id: studentId }, data: { arabicGroupId: null } });
    return;
  }
  const wrongClass = student.arabicGroup && student.arabicGroup.arabicClassId !== student.arabicClassId;
  if (student.arabicGroup && !wrongClass) return;
  const match = await tx.arabicClassGroup.findFirst({ where: { arabicClassId: student.arabicClassId, gender: student.gender }, select: { id: true } });
  if (wrongClass || match) await tx.student.update({ where: { id: studentId }, data: { arabicGroupId: match?.id ?? null } });
}

/**
 * Groups of an Arabic class shared by several teachers (girls / boys…), set by the direction only. Same screen
 * as the French classes' groups: each pupil is identified by their own id (sent as `enrollmentId`).
 */
@Injectable()
export class ArabicClassGroupsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The class, the teachers who may lead a group (its teacher first, then every teacher), its groups and its pupils. */
  async overview(arabicClassId: string) {
    const room = await this.prisma.arabicClass.findUnique({ where: { id: arabicClassId }, select: { id: true, name: true, teacherId: true } });
    if (!room) throw new NotFoundException('Classe d’arabe introuvable.');
    const [teachers, groups, students] = await Promise.all([
      this.prisma.user.findMany({ where: { OR: [{ role: { in: TEACHING_ROLES as any } }, { roles: { hasSome: TEACHING_ROLES } }] }, select: { id: true, firstName: true, lastName: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] }),
      this.prisma.arabicClassGroup.findMany({ where: { arabicClassId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, gender: true, teacherId: true, teacher: { select: { firstName: true, lastName: true } } } }),
      this.prisma.student.findMany({
        where: { arabicClassId, status: 'ACTIVE' },
        select: { id: true, firstName: true, lastName: true, matricule: true, gender: true, arabicGroupId: true },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
    ]);
    const ordered = [...teachers.filter(row => row.id === room.teacherId), ...teachers.filter(row => row.id !== room.teacherId)];
    return {
      classroom: { id: room.id, name: room.name },
      arabic: true,
      teachers: ordered.map(row => ({ id: row.id, name: `${row.firstName} ${row.lastName}`.trim() })),
      groups: groups.map(group => ({ id: group.id, name: group.name, gender: group.gender, teacherId: group.teacherId, teacherName: group.teacher ? `${group.teacher.firstName} ${group.teacher.lastName}`.trim() : null, count: students.filter(row => row.arabicGroupId === group.id).length })),
      pupils: students.map(row => ({ enrollmentId: row.id, studentId: row.id, firstName: row.firstName, lastName: row.lastName, matricule: row.matricule, gender: row.gender, groupId: row.arabicGroupId })),
    };
  }

  /** Replaces the class's groups: kept (by id), renamed, created; a removed group frees its pupils. */
  async save(arabicClassId: string, input: { groups?: GroupInput[] }, actor: ActingUser) {
    const author = actorStamp(actor);
    const { teachers, classroom } = await this.overview(arabicClassId);
    const list = Array.isArray(input?.groups) ? input.groups : null;
    if (!list || list.length > 10) throw new BadRequestException('Indiquez au plus 10 groupes.');
    const rows = list.map(group => ({
      id: group.id ? String(group.id) : undefined,
      name: String(group.name || '').trim().replace(/\s+/g, ' '),
      gender: group.gender ? String(group.gender) : null,
      teacherId: group.teacherId ? String(group.teacherId) : null,
    }));
    for (const row of rows) {
      if (!row.name || row.name.length > 60) throw new BadRequestException('Chaque groupe a un nom (60 caractères au plus).');
      if (row.gender && !GENDERS.includes(row.gender)) throw new BadRequestException('Sexe du groupe invalide.');
      if (row.teacherId && !teachers.some(teacher => teacher.id === row.teacherId)) throw new BadRequestException('Enseignant introuvable : il faut un compte enseignant ou oustaz.');
    }
    const names = rows.map(row => row.name.toLowerCase());
    if (new Set(names).size !== names.length) throw new BadRequestException('Deux groupes ont le même nom.');
    const genders = rows.map(row => row.gender).filter(Boolean);
    if (new Set(genders).size !== genders.length) throw new BadRequestException('Un seul groupe par sexe.');
    await this.prisma.$transaction(async tx => {
      const existing = await tx.arabicClassGroup.findMany({ where: { arabicClassId }, select: { id: true } });
      const ids = new Set(existing.map(row => row.id));
      if (rows.some(row => row.id && !ids.has(row.id))) throw new BadRequestException('Groupe introuvable dans cette classe.');
      const kept = new Set(rows.filter(row => row.id).map(row => row.id!));
      await tx.arabicClassGroup.deleteMany({ where: { arabicClassId, id: { notIn: [...kept] } } });
      // Temporary names first, so two groups may swap their names.
      for (const row of rows.filter(item => item.id)) await tx.arabicClassGroup.update({ where: { id: row.id }, data: { name: `__${row.id}` } });
      for (const [index, row] of rows.entries()) {
        const data = { name: row.name, gender: row.gender, teacherId: row.teacherId, sortOrder: index };
        if (row.id) await tx.arabicClassGroup.update({ where: { id: row.id }, data });
        else await tx.arabicClassGroup.create({ data: { ...data, arabicClassId } });
      }
      await tx.businessAudit.create({ data: { action: 'ARABIC_CLASS_GROUPS_UPDATED', entityId: arabicClassId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ classroom: classroom.name, groups: rows.map(row => ({ name: row.name, teacher: teachers.find(teacher => teacher.id === row.teacherId)?.name || null })) }) } });
    });
    return this.overview(arabicClassId);
  }

  /** Two groups, girls and boys (created if missing), and every pupil of the class placed by sex. */
  async splitByGender(arabicClassId: string, actor: ActingUser) {
    const author = actorStamp(actor);
    const { classroom } = await this.overview(arabicClassId);
    await this.prisma.$transaction(async tx => {
      const groups = await tx.arabicClassGroup.findMany({ where: { arabicClassId }, select: { id: true, name: true, gender: true } });
      const byGender: Record<string, string> = {};
      for (const gender of GENDERS) {
        let group = groups.find(row => row.gender === gender);
        if (!group) {
          const name = groups.some(row => row.name.toLowerCase() === GENDER_NAMES[gender].toLowerCase()) ? `${GENDER_NAMES[gender]} (${gender === 'FEMALE' ? 'F' : 'G'})` : GENDER_NAMES[gender];
          group = await tx.arabicClassGroup.create({ data: { arabicClassId, name, gender, sortOrder: gender === 'FEMALE' ? 0 : 1 }, select: { id: true, name: true, gender: true } });
        }
        byGender[gender] = group.id;
      }
      for (const gender of GENDERS) await tx.student.updateMany({ where: { arabicClassId, gender: gender as any }, data: { arabicGroupId: byGender[gender] } });
      await tx.businessAudit.create({ data: { action: 'ARABIC_CLASS_GROUPS_SPLIT_BY_GENDER', entityId: arabicClassId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ classroom: classroom.name }) } });
    });
    return this.overview(arabicClassId);
  }

  /** Moves pupils of the class into a group, or out of every group (groupId null). Pupils are sent by their id. */
  async assign(arabicClassId: string, input: { enrollmentIds?: string[]; groupId?: string | null }, actor: ActingUser) {
    const author = actorStamp(actor);
    const ids = Array.isArray(input?.enrollmentIds) ? [...new Set(input.enrollmentIds.map(String))] : [];
    if (!ids.length || ids.length > 500) throw new BadRequestException('Choisissez les élèves à déplacer.');
    const groupId = input?.groupId ? String(input.groupId) : null;
    await this.prisma.$transaction(async tx => {
      if (groupId && !(await tx.arabicClassGroup.findFirst({ where: { id: groupId, arabicClassId }, select: { id: true } }))) throw new BadRequestException('Groupe introuvable dans cette classe.');
      const found = await tx.student.count({ where: { id: { in: ids }, arabicClassId } });
      if (found !== ids.length) throw new BadRequestException('Un des élèves n’est pas dans cette classe d’arabe.');
      await tx.student.updateMany({ where: { id: { in: ids }, arabicClassId }, data: { arabicGroupId: groupId } });
      await tx.businessAudit.create({ data: { action: 'ARABIC_CLASS_GROUP_PUPILS_MOVED', entityId: arabicClassId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ pupils: ids.length, groupId }) } });
    });
    return this.overview(arabicClassId);
  }
}
