import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { parentStudentScope } from '../auth/parent-scope';
import { oustazCircles, oustazOnly, validCircles } from '../auth/halkha-scope';
import { JUZ_AMMA_FIRST, SURAHS } from './quran-surahs';

export const MEMORIZATION_STATUSES = ['LEARNING', 'MEMORIZED', 'REVIEW'] as const;
export const APPRECIATIONS = ['EXCELLENT', 'TRES_BIEN', 'BIEN', 'PASSABLE', 'INSUFFISANT'] as const;
const JUZ_AMMA_SIZE = 114 - JUZ_AMMA_FIRST + 1;

type Entry = { surah: number; status: string; recitedAt?: Date | null };

/** Counts for one pupil: surahs and verses memorized, Juz Amma progress, last recitation. */
export function memorizationSummary(entries: Entry[]) {
  const memorized = entries.filter(entry => entry.status === 'MEMORIZED');
  const ayahs = memorized.reduce((sum, entry) => sum + (SURAHS[entry.surah - 1]?.[3] || 0), 0);
  const lastRecitedAt = entries.reduce<Date | null>((last, entry) => entry.recitedAt && (!last || entry.recitedAt > last) ? entry.recitedAt : last, null);
  return {
    memorized: memorized.length,
    learning: entries.filter(entry => entry.status === 'LEARNING').length,
    review: entries.filter(entry => entry.status === 'REVIEW').length,
    ayahsMemorized: ayahs,
    juzAmma: memorized.filter(entry => entry.surah >= JUZ_AMMA_FIRST).length,
    juzAmmaTotal: JUZ_AMMA_SIZE,
    lastRecitedAt: lastRecitedAt ? lastRecitedAt.toISOString() : null,
  };
}

@Injectable()
export class QuranMemorizationService {
  constructor(private readonly prisma: PrismaService) {}

  private async currentYearId() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true }, orderBy: { startDate: 'desc' } });
    return year?.id;
  }

  /** Active pupils with their progress, filtered by class and/or halkha, plus the per-class averages. */
  /** The halkhas an oustaz is limited to; null for everyone who sees all the pupils. */
  async circlesOf(user: any): Promise<string[] | null> {
    const roles: string[] = user?.roles || [];
    if (!oustazOnly(roles) || roles.includes('ENSEIGNANT')) return null;
    return oustazCircles(this.prisma, user);
  }

  private async inCircles(studentId: string, circles: string[]) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId }, select: { quranCircle: true } });
    if (!student) throw new NotFoundException('Élève introuvable.');
    return Boolean(student.quranCircle && circles.includes(student.quranCircle));
  }

  /** An oustaz records the memorization of the pupils of his halkhas only. */
  private async assertCanWrite(studentId: string, user: any) {
    const circles = await this.circlesOf(user);
    if (circles && !(await this.inCircles(studentId, circles))) throw new ForbiddenException('Cet élève n’est pas dans une de vos halkhas.');
  }

  async overview(filters: { classroomId?: string; quranCircle?: string }, user?: any) {
    const circles = await this.circlesOf(user);
    if (circles && filters.quranCircle && !circles.includes(filters.quranCircle)) throw new ForbiddenException('Cette halkha ne vous est pas attribuée.');
    const academicYearId = await this.currentYearId();
    const students = await this.prisma.student.findMany({
      where: {
        status: 'ACTIVE',
        ...(filters.quranCircle ? { quranCircle: filters.quranCircle === '__NONE__' ? null : filters.quranCircle } : {}),
        ...(circles && !filters.quranCircle ? { quranCircle: { in: circles } } : {}),
        ...(filters.classroomId ? { enrollments: { some: { classroomId: filters.classroomId, academicYearId } } } : {}),
      },
      select: {
        id: true, firstName: true, lastName: true, matricule: true, gender: true, quranCircle: true, quranLevel: true, photoUrl: true,
        enrollments: { where: { academicYearId }, select: { classroom: { select: { id: true, name: true } } }, take: 1 },
        quranMemorization: { select: { surah: true, status: true, recitedAt: true } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const rows = students.map(({ enrollments, quranMemorization, ...student }) => ({
      ...student, classroom: enrollments[0]?.classroom || null, ...memorizationSummary(quranMemorization),
    }));
    const byClass = new Map<string, { classroomId: string | null; name: string; students: number; memorized: number }>();
    for (const row of rows) {
      const key = row.classroom?.id || 'none';
      const bucket = byClass.get(key) || { classroomId: row.classroom?.id || null, name: row.classroom?.name || 'Sans classe', students: 0, memorized: 0 };
      bucket.students += 1;
      bucket.memorized += row.memorized;
      byClass.set(key, bucket);
    }
    const totalMemorized = rows.reduce((sum, row) => sum + row.memorized, 0);
    return {
      students: rows,
      summary: {
        students: rows.length,
        totalMemorized,
        averageMemorized: rows.length ? Math.round((totalMemorized / rows.length) * 10) / 10 : 0,
        juzAmmaComplete: rows.filter(row => row.juzAmma === JUZ_AMMA_SIZE).length,
        toReview: rows.reduce((sum, row) => sum + row.review, 0),
        byClass: [...byClass.values()].map(bucket => ({ ...bucket, average: Math.round((bucket.memorized / bucket.students) * 10) / 10 })).sort((a, b) => b.average - a.average),
      },
    };
  }

  private async assertParentOwns(studentId: string, user: any) {
    const roles: string[] = user?.roles || [];
    if (!roles.includes('PARENT') || roles.some(role => ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT'].includes(role))) return;
    const scope = await parentStudentScope(this.prisma, user);
    const owned = await this.prisma.student.count({ where: { AND: [{ id: studentId }, scope] } });
    if (!owned) throw new ForbiddenException('Cet élève n’est pas rattaché à votre compte.');
  }

  /** One pupil's sheet: every surah with its status, and the summary. */
  async student(studentId: string, user?: any) {
    const circles = await this.circlesOf(user);
    if (circles && !(await this.inCircles(studentId, circles))) {
      if (!(user?.roles || []).includes('PARENT')) throw new ForbiddenException('Cet élève n’est pas dans une de vos halkhas.');
      await this.assertParentOwns(studentId, user);
    } else if (!circles) await this.assertParentOwns(studentId, user);
    const academicYearId = await this.currentYearId();
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true, firstName: true, lastName: true, matricule: true, quranCircle: true, quranLevel: true,
        enrollments: { where: { academicYearId }, select: { classroom: { select: { id: true, name: true } } }, take: 1 },
        quranMemorization: { orderBy: { surah: 'asc' } },
      },
    });
    if (!student) throw new NotFoundException('Élève introuvable.');
    const { enrollments, quranMemorization, ...rest } = student;
    return { student: { ...rest, classroom: enrollments[0]?.classroom || null }, entries: quranMemorization, summary: memorizationSummary(quranMemorization) };
  }

  /** Sets (or clears, with status null) the status of one surah for one pupil. */
  async setSurah(studentId: string, surahValue: string, body: { status?: string | null; appreciation?: string | null; comment?: string | null; recitedAt?: string | null }, actor: ActingUser) {
    await this.assertCanWrite(studentId, actor);
    const surah = Number(surahValue);
    if (!Number.isInteger(surah) || surah < 1 || surah > 114) throw new BadRequestException('Numéro de sourate invalide (1 à 114).');
    const student = await this.prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!student) throw new NotFoundException('Élève introuvable.');
    if (!body?.status) {
      await this.prisma.quranMemorization.deleteMany({ where: { studentId, surah } });
      return this.student(studentId);
    }
    if (!(MEMORIZATION_STATUSES as readonly string[]).includes(body.status)) throw new BadRequestException('Statut invalide.');
    const appreciation = body.appreciation || null;
    if (appreciation && !(APPRECIATIONS as readonly string[]).includes(appreciation)) throw new BadRequestException('Appréciation invalide.');
    let recitedAt: Date | null = null;
    if (body.recitedAt) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.recitedAt)) throw new BadRequestException('Date de récitation invalide (AAAA-MM-JJ).');
      recitedAt = new Date(`${body.recitedAt}T00:00:00.000Z`);
      if (recitedAt.getTime() > Date.now() + 86_400_000) throw new BadRequestException('La date de récitation ne peut pas être dans le futur.');
    } else if (body.status === 'MEMORIZED') recitedAt = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const comment = body.comment ? String(body.comment).trim().slice(0, 500) || null : null;
    const author = actorStamp(actor);
    const data = { status: body.status, appreciation, comment, recitedAt, recordedById: author.id, recordedByName: author.name };
    await this.prisma.quranMemorization.upsert({ where: { studentId_surah: { studentId, surah } }, create: { studentId, surah, ...data }, update: data });
    return this.student(studentId);
  }

  /** The pupil's Quran level (stage of memorization), kept on the pupil record. */
  async setLevel(studentId: string, body: { quranLevel?: string | null }, actor: ActingUser) {
    await this.assertCanWrite(studentId, actor);
    const quranLevel = String(body?.quranLevel ?? '').trim();
    if (quranLevel.length > 400) throw new BadRequestException('Le niveau du Coran ne peut pas dépasser 400 caractères.');
    const author = actorStamp(actor);
    const before = await this.prisma.student.findUnique({ where: { id: studentId }, select: { quranLevel: true } });
    if (!before) throw new NotFoundException('Élève introuvable.');
    await this.prisma.$transaction([
      this.prisma.student.update({ where: { id: studentId }, data: { quranLevel: quranLevel || null, updatedById: author.id, updatedByName: author.name } }),
      this.prisma.businessAudit.create({ data: { action: 'STUDENT_QURAN_LEVEL_UPDATED', entityId: studentId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ previous: before.quranLevel, quranLevel: quranLevel || null }) } }),
    ]);
    return this.student(studentId);
  }

  /** Boarding oustaz accounts and the halkhas each one manages (administration and direction). */
  async oustazAssignments() {
    const users = await this.prisma.user.findMany({
      where: { OR: [{ role: 'OUSTAZ' }, { roles: { has: 'OUSTAZ' } }] },
      select: { id: true, firstName: true, lastName: true, username: true, quranCircles: { select: { circle: true }, orderBy: { circle: 'asc' } } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return users.map(user => ({ id: user.id, name: `${user.firstName} ${user.lastName}`.trim() || user.username, username: user.username, circles: user.quranCircles.map(row => row.circle) }));
  }

  /** Replaces the halkhas of one oustaz; the change is kept in the audit log. */
  async assignOustaz(userId: string, body: { circles?: unknown }, actor: ActingUser) {
    let circles: string[];
    try { circles = validCircles(body?.circles); } catch (error: any) { throw new BadRequestException(error.message); }
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, roles: true, firstName: true, lastName: true, quranCircles: { select: { circle: true } } } });
    if (!user) throw new NotFoundException('Compte introuvable.');
    if (user.role !== 'OUSTAZ' && !user.roles.includes('OUSTAZ')) throw new BadRequestException('Ce compte n’a pas le rôle Oustaz de l’internat.');
    const author = actorStamp(actor);
    await this.prisma.$transaction([
      this.prisma.quranCircleTeacher.deleteMany({ where: { userId, circle: { notIn: circles } } }),
      ...circles.map(circle => this.prisma.quranCircleTeacher.upsert({ where: { circle_userId: { circle, userId } }, update: {}, create: { circle, userId } })),
      this.prisma.businessAudit.create({ data: { action: 'OUSTAZ_HALKHAS_UPDATED', entityId: userId, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ oustaz: `${user.firstName} ${user.lastName}`.trim(), previous: user.quranCircles.map(row => row.circle).sort(), circles: [...circles].sort() }) } }),
    ]);
    return (await this.oustazAssignments()).find(row => row.id === userId);
  }
}
