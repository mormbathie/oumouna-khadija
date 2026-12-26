import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';

type Tx = Prisma.TransactionClient | PrismaService;
const GENDERS = ['FEMALE', 'MALE'];
const GENDER_NAMES: Record<string, string> = { FEMALE: 'Filles', MALE: 'Garçons' };

/**
 * Keeps a pupil's group consistent with their class after an enrollment is written: a group of another
 * class is dropped, and a pupil without a group joins the class's group of their sex, if there is one.
 */
export async function placeInGroup(tx: Tx, studentId: string, academicYearId: string) {
  const enrollment = await tx.enrollment.findUnique({
    where: { studentId_academicYearId: { studentId, academicYearId } },
    select: { id: true, classroomId: true, classGroup: { select: { classroomId: true } }, student: { select: { gender: true } } },
  });
  if (!enrollment) return;
  const wrongClass = enrollment.classGroup && enrollment.classGroup.classroomId !== enrollment.classroomId;
  if (enrollment.classGroup && !wrongClass) return;
  const match = await tx.classGroup.findFirst({ where: { classroomId: enrollment.classroomId, gender: enrollment.student.gender }, select: { id: true } });
  if (wrongClass || match) await tx.enrollment.update({ where: { id: enrollment.id }, data: { classGroupId: match?.id ?? null } });
}

export type GroupInput = { id?: string; name?: string; gender?: string | null; teacherId?: string | null };

/** Groups of a class shared by several teachers (girls / boys…): set by the direction only. */
@Injectable()
export class ClassGroupsService {
  constructor(private readonly prisma: PrismaService) {}

  private async classroom(id: string) {
    const classroom = await this.prisma.classroom.findUnique({
      where: { id },
      select: {
        id: true, name: true,
        teacher: { select: { id: true, firstName: true, lastName: true } },
        coTeachers: { select: { user: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!classroom) throw new NotFoundException('Classe introuvable.');
    return classroom;
  }

  /** The class, its teachers, its groups and its pupils with their group. */
  async overview(classroomId: string) {
    const classroom = await this.classroom(classroomId);
    const teachers = [classroom.teacher, ...classroom.coTeachers.map(row => row.user)].filter((row): row is NonNullable<typeof row> => Boolean(row))
      .filter((row, index, all) => all.findIndex(other => other.id === row.id) === index)
      .map(row => ({ id: row.id, name: `${row.firstName} ${row.lastName}`.trim() }));
    const [groups, enrollments] = await Promise.all([
      this.prisma.classGroup.findMany({ where: { classroomId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, gender: true, teacherId: true, teacher: { select: { firstName: true, lastName: true } } } }),
      this.prisma.enrollment.findMany({
        where: { classroomId, status: 'REGISTERED', student: { status: 'ACTIVE' } },
        select: { id: true, classGroupId: true, student: { select: { id: true, firstName: true, lastName: true, matricule: true, gender: true } } },
        orderBy: [{ student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
      }),
    ]);
    return {
      classroom: { id: classroom.id, name: classroom.name },
      teachers,
      groups: groups.map(group => ({ id: group.id, name: group.name, gender: group.gender, teacherId: group.teacherId, teacherName: group.teacher ? `${group.teacher.firstName} ${group.teacher.lastName}`.trim() : null, count: enrollments.filter(row => row.classGroupId === group.id).length })),
      pupils: enrollments.map(row => ({ enrollmentId: row.id, studentId: row.student.id, firstName: row.student.firstName, lastName: row.student.lastName, matricule: row.student.matricule, gender: row.student.gender, groupId: row.classGroupId })),
    };
  }

  /** Replaces the class's groups: kept (by id), renamed, created; a removed group frees its pupils. */
  async save(classroomId: string, input: { groups?: GroupInput[] }, actor: ActingUser) {
    const author = actorStamp(actor);
    const { teachers } = await this.overview(classroomId);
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
      if (row.teacherId && !teachers.some(teacher => teacher.id === row.teacherId)) throw new BadRequestException('L’enseignant d’un groupe doit enseigner dans la classe : ajoutez-le d’abord à la classe.');
    }
    const names = rows.map(row => row.name.toLowerCase());
    if (new Set(names).size !== names.length) throw new BadRequestException('Deux groupes ont le même nom.');
    const genders = rows.map(row => row.gender).filter(Boolean);
    if (new Set(genders).size !== genders.length) throw new BadRequestException('Un seul groupe par sexe.');
    await this.prisma.$transaction(async tx => {
      const existing = await tx.classGroup.findMany({ where: { classroomId }, select: { id: true } });
      const ids = new Set(existing.map(row => row.id));
      if (rows.some(row => row.id && !ids.has(row.id))) throw new BadRequestException('Groupe introuvable dans cette classe.');
      const kept = new Set(rows.filter(row => row.id).map(row => row.id!));
      await tx.classGroup.deleteMany({ where: { classroomId, id: { notIn: [...kept] } } });
      // Temporary names first, so two groups may swap their names.
      for (const row of rows.filter(item => item.id)) await tx.classGroup.update({ where: { id: row.id }, data: { name: `__${row.id}` } });
      for (const [index, row] of rows.entries()) {
        const data = { name: row.name, gender: row.gender, teacherId: row.teacherId, sortOrder: index };
        if (row.id) await tx.classGroup.update({ where: { id: row.id }, data });
        else await tx.classGroup.create({ data: { ...data, classroomId } });
      }
      await tx.businessAudit.create({ data: { action: 'CLASS_GROUPS_UPDATED', entityId: classroomId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ groups: rows.map(row => ({ name: row.name, teacher: teachers.find(teacher => teacher.id === row.teacherId)?.name || null })) }) } });
    });
    return this.overview(classroomId);
  }

  /** Two groups, girls and boys (created if missing), and every pupil of the class placed by sex. */
  async splitByGender(classroomId: string, actor: ActingUser) {
    const author = actorStamp(actor);
    await this.classroom(classroomId);
    await this.prisma.$transaction(async tx => {
      const groups = await tx.classGroup.findMany({ where: { classroomId }, select: { id: true, name: true, gender: true } });
      const byGender: Record<string, string> = {};
      for (const gender of GENDERS) {
        let group = groups.find(row => row.gender === gender);
        if (!group) {
          const name = groups.some(row => row.name.toLowerCase() === GENDER_NAMES[gender].toLowerCase()) ? `${GENDER_NAMES[gender]} (${gender === 'FEMALE' ? 'F' : 'G'})` : GENDER_NAMES[gender];
          group = await tx.classGroup.create({ data: { classroomId, name, gender, sortOrder: gender === 'FEMALE' ? 0 : 1 }, select: { id: true, name: true, gender: true } });
        }
        byGender[gender] = group.id;
      }
      for (const gender of GENDERS) {
        await tx.enrollment.updateMany({ where: { classroomId, student: { gender: gender as any } }, data: { classGroupId: byGender[gender] } });
      }
      await tx.businessAudit.create({ data: { action: 'CLASS_GROUPS_SPLIT_BY_GENDER', entityId: classroomId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({}) } });
    });
    return this.overview(classroomId);
  }

  /** Moves pupils of the class into a group, or out of every group (groupId null). */
  async assign(classroomId: string, input: { enrollmentIds?: string[]; groupId?: string | null }, actor: ActingUser) {
    const author = actorStamp(actor);
    const ids = Array.isArray(input?.enrollmentIds) ? [...new Set(input.enrollmentIds.map(String))] : [];
    if (!ids.length || ids.length > 500) throw new BadRequestException('Choisissez les élèves à déplacer.');
    const groupId = input?.groupId ? String(input.groupId) : null;
    await this.prisma.$transaction(async tx => {
      if (groupId && !(await tx.classGroup.findFirst({ where: { id: groupId, classroomId }, select: { id: true } }))) throw new BadRequestException('Groupe introuvable dans cette classe.');
      const found = await tx.enrollment.count({ where: { id: { in: ids }, classroomId } });
      if (found !== ids.length) throw new BadRequestException('Un des élèves n’est pas dans cette classe.');
      await tx.enrollment.updateMany({ where: { id: { in: ids }, classroomId }, data: { classGroupId: groupId } });
      await tx.businessAudit.create({ data: { action: 'CLASS_GROUP_PUPILS_MOVED', entityId: classroomId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ pupils: ids.length, groupId }) } });
    });
    return this.overview(classroomId);
  }
}
