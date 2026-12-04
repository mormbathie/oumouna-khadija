import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { parentStudentScope } from '../auth/parent-scope';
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
  async overview(filters: { classroomId?: string; quranCircle?: string }) {
    const academicYearId = await this.currentYearId();
    const students = await this.prisma.student.findMany({
      where: {
        status: 'ACTIVE',
        ...(filters.quranCircle ? { quranCircle: filters.quranCircle === '__NONE__' ? null : filters.quranCircle } : {}),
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
    await this.assertParentOwns(studentId, user);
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
}
