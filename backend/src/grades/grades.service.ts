import { pupilsTaughtBy, taughtBy, teacherEmails, teaches, teachesClasses } from '../auth/teacher-scope';
import { ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { Prisma, Term } from '@prisma/client';
import { rankShown, schoolSettings } from '../settings/school-settings';
import { MAX_EXAM_NUMBER, classStatistics, computeReport, exAequoIds, examLabel, isComposition, parseExamType, round2 } from './grading';

const TERMS: Term[] = ['TRIMESTRE_1', 'TRIMESTRE_2', 'TRIMESTRE_3'] as Term[];

@Injectable()
export class GradesService {
  constructor(private prisma: PrismaService) {}

  private async assignedClassIds(requester: any): Promise<string[] | null> {
    const roles: string[] = requester?.roles || [];
    if (!teachesClasses(roles) || roles.includes('ADMIN') || roles.includes('DIRECTEUR')) return null;
    if (!requester?.email) return [];
    const classes = await this.prisma.classroom.findMany({
      where: taughtBy(requester.email), select: { id: true },
    });
    return classes.map((item) => item.id);
  }

  /** Enrollments a teacher may mark: in a class shared by groups (girls / boys…), only their own group. */
  private static pupilFilter(requester: any): Prisma.EnrollmentWhereInput {
    const roles: string[] = requester?.roles || [];
    if (!teachesClasses(roles) || roles.includes('ADMIN') || roles.includes('DIRECTEUR')) return {};
    return pupilsTaughtBy(requester?.email);
  }

  /** Every one of these pupils is in the teacher's own group (always true outside a class shared by groups). */
  private async assertSeesPupils(studentIds: string[], classroomId: string, requester: any) {
    const filter = GradesService.pupilFilter(requester);
    const ids = [...new Set(studentIds)];
    if (!Object.keys(filter).length || !ids.length) return;
    const found = await this.prisma.enrollment.count({ where: { studentId: { in: ids }, classroomId, ...filter } });
    if (found !== ids.length) throw new ForbiddenException('Cet élève n’est pas dans votre groupe.');
  }

  private async assertCanTeachClass(classroomId: string, requester: any) {
    const ids = await this.assignedClassIds(requester);
    if (ids && !ids.includes(classroomId)) throw new ForbiddenException('Cette classe ne vous est pas affectée.');
  }

  private static lockKey(classroomId: string, academicYearId: string, term: Term) { return `FR:${classroomId}:${academicYearId}:${term}`; }
  private static readonly TERM_NAMES: Record<string, string> = { TRIMESTRE_1: '1er trimestre', TRIMESTRE_2: '2e trimestre', TRIMESTRE_3: '3e trimestre' };

  /** Refuses any change to the marks of a class and term the direction has locked. */
  private async assertUnlocked(db: Prisma.TransactionClient | PrismaService, classroomId: string, academicYearId: string, term: Term) {
    const lock = await db.gradeLock.findUnique({ where: { key: GradesService.lockKey(classroomId, academicYearId, term) } });
    if (lock) throw new ForbiddenException(`Les notes du ${GradesService.TERM_NAMES[term] || term} de cette classe sont verrouillées (par ${lock.lockedByName}). Demandez à la direction de les déverrouiller.`);
  }

  /** Whether the marks of a class and term are locked, and by whom. */
  async lockState(input: { classroomId: string; term: Term; academicYearId?: string }, requester?: any) {
    if (!GradesService.TERM_NAMES[input.term]) throw new BadRequestException('Trimestre invalide.');
    if (!input.classroomId) throw new BadRequestException('Classe manquante.');
    await this.assertCanTeachClass(input.classroomId, requester);
    const academicYearId = await this.classYear(input.classroomId, input.academicYearId);
    const lock = await this.prisma.gradeLock.findUnique({ where: { key: GradesService.lockKey(input.classroomId, academicYearId, input.term) } });
    return lock ? { locked: true, lockedByName: lock.lockedByName, lockedAt: lock.lockedAt } : { locked: false };
  }

  /** Locks (or unlocks) the marks of a class for a term: direction only, recorded in the audit log. Report cards can still be made. */
  async setLock(input: { classroomId: string; term: Term; academicYearId?: string; locked: boolean }, actor: ActingUser & any) {
    if (!GradesService.TERM_NAMES[input.term]) throw new BadRequestException('Trimestre invalide.');
    if (typeof input.locked !== 'boolean') throw new BadRequestException('Indiquez s’il faut verrouiller ou déverrouiller.');
    if (!input.classroomId) throw new BadRequestException('Classe manquante.');
    const author = actorStamp(actor);
    const academicYearId = await this.classYear(input.classroomId, input.academicYearId);
    const key = GradesService.lockKey(input.classroomId, academicYearId, input.term);
    await this.prisma.$transaction(async (tx) => {
      if (input.locked) await tx.gradeLock.upsert({ where: { key }, update: {}, create: { key, track: 'FR', classroomId: input.classroomId, academicYearId, term: input.term, lockedById: author.id, lockedByName: author.name } });
      else await tx.gradeLock.deleteMany({ where: { key } });
      await tx.businessAudit.create({ data: { action: input.locked ? 'GRADES_LOCKED' : 'GRADES_UNLOCKED', entityId: key, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ classroomId: input.classroomId, academicYearId, term: input.term }) } });
    });
    return this.lockState(input, actor);
  }

  /**
   * Marks entered or report cards made: written in the audit log, so that the direction is told
   * (notification « Notes et bulletins »). Skipped when the author is unknown (internal calls).
   */
  private async auditGrades(tx: Prisma.TransactionClient | PrismaService, action: string, entityId: string, actor: any, details: object) {
    if (!actor?.userId || !actor?.username) return;
    const author = actorStamp(actor);
    await tx.businessAudit.create({ data: { action, entityId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }

  /** The year of a class (its own), or the given one. */
  private async classYear(classroomId: string, academicYearId?: string) {
    if (academicYearId) return academicYearId;
    const classroom = await this.prisma.classroom.findUnique({ where: { id: classroomId }, select: { academicYearId: true } });
    if (!classroom) throw new NotFoundException('Classe introuvable.');
    return classroom.academicYearId || await this.yearId();
  }

  private async yearId(academicYearId?: string) {
    if (academicYearId) return academicYearId;
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    if (!year) throw new BadRequestException('Année académique introuvable');
    return year.id;
  }

  async getGrades(params: {
    classroomId?: string;
    subjectId?: string;
    term?: Term;
    studentId?: string;
    academicYearId?: string;
    examType?: string;
  }, requester?: any) {
    const { classroomId, subjectId, term, studentId, academicYearId, examType } = params;
    const where: any = {};

    const assignedIds = await this.assignedClassIds(requester);
    if (assignedIds) {
      if (classroomId && !assignedIds.includes(classroomId)) throw new ForbiddenException('Cette classe ne vous est pas affectée.');
      where.classroomId = classroomId || { in: assignedIds };
      where.student = { enrollments: { some: GradesService.pupilFilter(requester) } };
    } else if (classroomId) where.classroomId = classroomId;
    if (subjectId) where.subjectId = subjectId;
    if (term) where.term = term;
    if (studentId) where.studentId = studentId;
    if (academicYearId) where.academicYearId = academicYearId;
    if (examType) where.examType = String(examType).trim().toUpperCase();

    return this.prisma.grade.findMany({
      where,
      include: {
        student: { select: { id: true, firstName: true, lastName: true, matricule: true } },
        subject: true,
        classroom: true,
      },
      orderBy: [{ date: 'desc' }, { student: { lastName: 'asc' } }],
    });
  }

  /** Checks shared by single and batch entry: evaluation type, subject of the class level. */
  private async entryContext(data: { classroomId: string; subjectId: string; examType?: string; academicYearId?: string }) {
    const examType = String(data.examType ?? '').trim().toUpperCase();
    if (!parseExamType(examType)) throw new BadRequestException(`Type d’évaluation « ${data.examType ?? ''} » inconnu : choisissez Composition, Devoir, Exercice ou Interrogation suivi d’un numéro de 1 à ${MAX_EXAM_NUMBER} (ex. COMPOSITION_1, DEVOIR_2).`);
    const subject = await this.prisma.subject.findUnique({ where: { id: data.subjectId } });
    if (!subject) throw new BadRequestException('Matière introuvable.');
    if (subject.track === 'AR') throw new BadRequestException(`${subject.name} est une matière d’arabe : elle se note dans la classe d’arabe de l’élève.`);
    const classroom = await this.prisma.classroom.findUnique({ where: { id: data.classroomId }, select: { id: true, name: true, level: true, academicYearId: true } });
    if (!classroom) throw new BadRequestException('Classe introuvable.');
    if (subject.level && classroom.level && subject.level.trim().toUpperCase() !== classroom.level.trim().toUpperCase()) {
      throw new BadRequestException(`La matière ${subject.name} est réservée au niveau ${subject.level} : elle ne peut pas être notée en ${classroom.level}.`);
    }
    const academicYearId = data.academicYearId || classroom.academicYearId || await this.yearId();
    return { examType, subject, academicYearId, className: classroom.name };
  }

  private checkScore(raw: unknown, subject: { name: string; maxScore: number }) {
    const score = Number(String(raw).replace(',', '.'));
    if (!Number.isFinite(score)) throw new BadRequestException(`Note « ${raw} » invalide.`);
    if (score < 0 || score > subject.maxScore) throw new BadRequestException(`Note ${score} hors du barème : ${subject.name} est notée sur ${subject.maxScore}`);
    return score;
  }

  /** One evaluation = one grade: saving it again replaces it (older duplicates are removed). */
  private async putGrade(tx: Prisma.TransactionClient, key: { studentId: string; subjectId: string; classroomId: string; academicYearId: string; term: Term; examType: string },
    values: { score: number; maxScore: number; coefficient: number; remarks?: string | null; date: Date }) {
    const existing = await tx.grade.findMany({ where: key, orderBy: { createdAt: 'asc' }, select: { id: true } });
    if (existing.length > 1) await tx.grade.deleteMany({ where: { id: { in: existing.slice(1).map(row => row.id) } } });
    if (existing.length) return { grade: await tx.grade.update({ where: { id: existing[0].id }, data: values }), replaced: true };
    return { grade: await tx.grade.create({ data: { ...key, ...values } }), replaced: false };
  }

  private lockEvaluation(tx: Prisma.TransactionClient, key: { classroomId: string; subjectId: string; academicYearId: string; term: string; examType: string }) {
    return tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`GRADE:${key.classroomId}:${key.subjectId}:${key.academicYearId}:${key.term}:${key.examType}`}))`);
  }

  async recordGrade(data: {
    studentId: string;
    subjectId: string;
    classroomId: string;
    academicYearId?: string;
    term: Term;
    score: number;
    examType?: string;
    remarks?: string;
    date?: string | Date;
  }, requester?: any) {
    await this.assertCanTeachClass(data.classroomId, requester);
    if (!TERMS.includes(data.term)) throw new BadRequestException('Trimestre invalide.');
    const enrolled = await this.prisma.enrollment.findFirst({
      where: { studentId: data.studentId, classroomId: data.classroomId, status: 'REGISTERED' },
      select: { id: true },
    });
    if (!enrolled) throw new BadRequestException('Cet élève n’est pas inscrit dans cette classe.');
    await this.assertSeesPupils([data.studentId], data.classroomId, requester);
    const { examType, subject, academicYearId, className } = await this.entryContext(data);
    const score = this.checkScore(data.score, subject);
    const key = { studentId: data.studentId, subjectId: subject.id, classroomId: data.classroomId, academicYearId, term: data.term, examType };
    const { grade } = await this.prisma.$transaction(async (tx) => {
      await this.lockEvaluation(tx, key);
      await this.assertUnlocked(tx, data.classroomId, academicYearId, data.term);
      const saved = await this.putGrade(tx, key, { score, maxScore: subject.maxScore, coefficient: subject.coefficient || 1, remarks: data.remarks || null, date: data.date ? new Date(data.date) : new Date() });
      await this.auditGrades(tx, 'GRADES_RECORDED', data.classroomId, requester, {
        classroomId: data.classroomId, className, subject: subject.name, exam: examLabel(examType), term: GradesService.TERM_NAMES[data.term], saved: 1, replaced: saved.replaced ? 1 : 0, deleted: 0,
      });
      return saved;
    });
    return this.prisma.grade.findUnique({ where: { id: grade.id }, include: { student: true, subject: true } });
  }

  /**
   * Whole class at once for one evaluation. A filled box saves (or replaces) the grade,
   * an emptied box (score null or '') deletes it. All or nothing.
   */
  async recordBatchGrades(data: {
    classroomId: string;
    subjectId: string;
    term: Term;
    examType: string;
    date?: string;
    academicYearId?: string;
    grades: { studentId: string; score: number | string | null; remarks?: string }[];
  }, requester?: any) {
    await this.assertCanTeachClass(data.classroomId, requester);
    if (!TERMS.includes(data.term)) throw new BadRequestException('Trimestre invalide.');
    if (!Array.isArray(data.grades)) throw new BadRequestException('Liste des notes manquante.');
    const { examType, subject, academicYearId, className } = await this.entryContext(data);
    const empty = (value: unknown) => value === null || value === undefined || String(value).trim() === '';
    const filled = data.grades.filter((row) => !empty(row.score)).map((row) => ({ ...row, score: this.checkScore(row.score, subject) }));
    const cleared = [...new Set(data.grades.filter((row) => empty(row.score)).map((row) => row.studentId))];
    const scoredIds = [...new Set(filled.map((row) => row.studentId))];
    if (scoredIds.length !== filled.length) throw new BadRequestException('Un élève apparaît deux fois dans la saisie.');
    const enrolledStudents = await this.prisma.enrollment.findMany({
      where: { classroomId: data.classroomId, status: 'REGISTERED', studentId: { in: scoredIds } },
      select: { studentId: true },
    });
    if (new Set(enrolledStudents.map((row) => row.studentId)).size !== scoredIds.length) throw new BadRequestException('La saisie contient un élève qui n’est pas inscrit dans cette classe.');
    await this.assertSeesPupils([...scoredIds, ...cleared], data.classroomId, requester);

    const date = data.date ? new Date(data.date) : new Date();
    const evaluation = { subjectId: subject.id, classroomId: data.classroomId, academicYearId, term: data.term, examType };
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockEvaluation(tx, evaluation);
      await this.assertUnlocked(tx, data.classroomId, academicYearId, data.term);
      let created = 0, replaced = 0;
      for (const row of filled) {
        const saved = await this.putGrade(tx, { ...evaluation, studentId: row.studentId },
          { score: row.score, maxScore: subject.maxScore, coefficient: subject.coefficient || 1, remarks: row.remarks?.trim() || null, date });
        if (saved.replaced) replaced++; else created++;
      }
      const deleted = cleared.length ? (await tx.grade.deleteMany({ where: { ...evaluation, studentId: { in: cleared } } })).count : 0;
      if (created + replaced + deleted) await this.auditGrades(tx, 'GRADES_RECORDED', data.classroomId, requester, {
        classroomId: data.classroomId, className, subject: subject.name, exam: examLabel(examType), term: GradesService.TERM_NAMES[data.term], saved: created + replaced, replaced, deleted,
      });
      return { created, replaced, deleted };
    });

    const parts = [`${result.created + result.replaced} note(s) enregistrée(s)`];
    if (result.replaced) parts.push(`dont ${result.replaced} corrigée(s)`);
    if (result.deleted) parts.push(`${result.deleted} supprimée(s)`);
    return {
      message: `${examLabel(examType)} — ${subject.name} (sur ${subject.maxScore}) : ${parts.join(', ')}.`,
      count: result.created + result.replaced,
      ...result,
    };
  }

  /** Evaluations already entered for a class, subject and term, with how many grades each. */
  async evaluations(classroomId: string, subjectId: string, term: Term, academicYearId?: string, requester?: any) {
    await this.assertCanTeachClass(classroomId, requester);
    const where: any = { classroomId, subjectId, term };
    if (academicYearId) where.academicYearId = academicYearId;
    const rows = await this.prisma.grade.groupBy({ by: ['examType'], where, _count: { _all: true } });
    const order = (examType: string) => {
      const parsed = parseExamType(examType);
      return parsed ? ['COMPOSITION', 'DEVOIR', 'EXERCICE', 'INTERROGATION'].indexOf(parsed.kind) * 100 + parsed.number : 1000;
    };
    return rows.map((row) => ({ examType: row.examType, label: examLabel(row.examType), count: row._count._all, counts: isComposition(row.examType) }))
      .sort((a, b) => order(a.examType) - order(b.examType));
  }

  private async computeFor(studentId: string, classroomId: string, term: Term, academicYearId: string) {
    const grades = await this.prisma.grade.findMany({
      where: { studentId, classroomId, term, academicYearId },
      include: { subject: true },
    });
    const subjects = [...new Map(grades.map((grade) => [grade.subjectId, grade.subject])).values()];
    return { grades, report: computeReport(grades, subjects) };
  }

  async generateReportCard(studentId: string, classroomId: string, term: Term, academicYearId?: string, requester?: any) {
    await this.assertCanTeachClass(classroomId, requester);
    await this.assertSeesPupils([studentId], classroomId, requester);
    const yrId = await this.yearId(academicYearId);
    const saved = await this.saveReportCard(studentId, classroomId, term, yrId);
    await this.updateClassRankings(classroomId, term, yrId);
    if (!saved) throw new BadRequestException('Aucune composition saisie pour cet élève ce trimestre : le bulletin ne peut pas être généré. Seules les compositions comptent dans la moyenne (les devoirs, exercices et interrogations n’y entrent pas).');
    const [classroom, student] = await Promise.all([
      this.prisma.classroom.findUnique({ where: { id: classroomId }, select: { name: true } }),
      this.prisma.student.findUnique({ where: { id: studentId }, select: { firstName: true, lastName: true } }),
    ]);
    await this.auditGrades(this.prisma, 'REPORT_CARDS_GENERATED', classroomId, requester, {
      classroomId, className: classroom?.name, term: GradesService.TERM_NAMES[term], count: 1, student: student ? `${student.firstName} ${student.lastName}` : undefined,
    });
    return this.getReportCardDetails(studentId, classroomId, term, yrId, requester);
  }

  /** Writes the card; without any composition, removes a stale one and returns null. */
  private async saveReportCard(studentId: string, classroomId: string, term: Term, yrId: string) {
    const { report } = await this.computeFor(studentId, classroomId, term, yrId);
    const where = { studentId_classroomId_academicYearId_term: { studentId, classroomId, academicYearId: yrId, term } };
    if (!report) {
      await this.prisma.reportCard.deleteMany({ where: { studentId, classroomId, academicYearId: yrId, term } });
      return null;
    }
    const values = {
      overallAverage: report.overallAverage,
      totalScore: round2(report.totalScore),
      totalMaxScore: round2(report.totalMaxScore),
      totalCoeff: report.totalCoeff,
      appreciation: report.appreciation,
    };
    return this.prisma.reportCard.upsert({
      where,
      update: { ...values, generatedAt: new Date() },
      create: { studentId, classroomId, academicYearId: yrId, term, ...values },
    });
  }

  async generateClassReportCards(classroomId: string, term: Term, academicYearId?: string, requester?: any) {
    const yrId = await this.yearId(academicYearId);
    const enrollments = await this.prisma.enrollment.findMany({
      where: { classroomId, academicYearId: yrId, status: 'REGISTERED' },
      select: { studentId: true },
    });
    let successCount = 0;
    for (const enr of enrollments) {
      if (await this.saveReportCard(enr.studentId, classroomId, term, yrId)) successCount++;
    }
    await this.updateClassRankings(classroomId, term, yrId);
    if (!successCount) throw new BadRequestException('Aucune composition saisie dans cette classe ce trimestre : aucun bulletin ne peut être généré. Seules les compositions comptent dans la moyenne.');
    const missing = enrollments.length - successCount;
    const classroom = await this.prisma.classroom.findUnique({ where: { id: classroomId }, select: { name: true } });
    await this.auditGrades(this.prisma, 'REPORT_CARDS_GENERATED', classroomId, requester, {
      classroomId, className: classroom?.name, term: GradesService.TERM_NAMES[term], count: successCount, withoutComposition: missing,
    });
    return {
      message: `${successCount} bulletin(s) généré(s) avec succès${missing ? ` ; ${missing} élève(s) sans composition, sans bulletin` : ''}.`,
      count: successCount,
      withoutComposition: missing,
    };
  }

  /** Ranks, class average, lowest and highest: within the class, or within each group of a class shared by groups. */
  private async updateClassRankings(classroomId: string, term: Term, academicYearId: string) {
    const reportCards = await this.prisma.reportCard.findMany({ where: { classroomId, term, academicYearId } });
    if (reportCards.length === 0) return;
    const groupOf = new Map((await this.prisma.enrollment.findMany({
      where: { classroomId, academicYearId, classGroupId: { not: null } }, select: { studentId: true, classGroupId: true },
    })).map((row) => [row.studentId, row.classGroupId!]));
    const parts = new Map<string, typeof reportCards>();
    for (const card of reportCards) {
      const key = groupOf.get(card.studentId) || '';
      parts.set(key, [...(parts.get(key) || []), card]);
    }
    const updates: Prisma.PrismaPromise<unknown>[] = [];
    for (const cards of parts.values()) {
      // Exact averages (points / scales × 10), not the rounded ones, so that ranks and the class average are right.
      const exact = cards.map((card) => ({ id: card.id,
        average: card.totalMaxScore ? ((card.totalScore || 0) / card.totalMaxScore) * 10 : card.overallAverage }));
      const stats = classStatistics(exact);
      for (const card of cards) updates.push(this.prisma.reportCard.update({
        where: { id: card.id },
        data: { rank: stats.ranks.get(card.id), classAverage: stats.classAverage, minAverage: stats.minAverage, maxAverage: stats.maxAverage },
      }));
    }
    await this.prisma.$transaction(updates);
  }

  async getReportCardDetails(studentId: string, classroomId: string, term: Term, academicYearId?: string, requester?: any) {
    await this.assertCanTeachClass(classroomId, requester);
    await this.assertSeesPupils([studentId], classroomId, requester);
    const yrId = await this.yearId(academicYearId);

    const reportCard = await this.prisma.reportCard.findFirst({
      where: { studentId, classroomId, term, academicYearId: yrId },
      include: {
        student: {
          include: { parent: !(await this.assignedClassIds(requester)) }, // teachers do not see the family
        },
        classroom: {
          include: { teacher: true },
        },
        academicYear: true,
      },
    });

    if (!reportCard) {
      throw new NotFoundException('Bulletin non encore généré pour cet élève');
    }

    const { grades, report } = await this.computeFor(studentId, classroomId, term, yrId);
    const subjectBreakdown = (report?.lines || []).map((line) => ({
      subjectName: line.subjectName,
      domain: line.domain,
      maxScore: line.maxScore,
      coefficient: line.coefficient,
      score: line.score,
      compositions: line.compositions,
      appreciation: line.appreciation,
    }));
    // Exercises, homework and quizzes: shown, but they do not count in the average.
    const otherEvaluations = grades.filter((grade) => !isComposition(grade.examType))
      .sort((a, b) => (a.subject.sortOrder - b.subject.sortOrder) || a.subject.name.localeCompare(b.subject.name, 'fr') || a.examType.localeCompare(b.examType, 'fr', { numeric: true }))
      .map((grade) => ({ subjectName: grade.subject.name, examType: grade.examType, label: examLabel(grade.examType), score: grade.score, maxScore: grade.maxScore }));

    return {
      ...reportCard,
      track: 'FR',
      // Rank printed only up to the rank chosen by the direction (1st to 5th by default).
      rankShown: rankShown(reportCard.rank, (await schoolSettings(this.prisma)).rankShownUpTo),
      exAequo: (await this.exAequo(classroomId, term, yrId!)).has(reportCard.id),
      averageScale: 10,
      subjectBreakdown,
      otherEvaluations,
    };
  }

  /** Cards of the class and term that share their rank (within the class, or within each group of the class). */
  private async exAequo(classroomId: string, term: Term, academicYearId: string) {
    const [cards, groups] = await Promise.all([
      this.prisma.reportCard.findMany({ where: { classroomId, term, academicYearId }, select: { id: true, studentId: true, rank: true } }),
      this.prisma.enrollment.findMany({ where: { classroomId, academicYearId, classGroupId: { not: null } }, select: { studentId: true, classGroupId: true } }),
    ]);
    const groupOf = new Map(groups.map(row => [row.studentId, row.classGroupId!]));
    return exAequoIds(cards.map(card => ({ id: card.id, rank: card.rank, pool: groupOf.get(card.studentId) || '' })));
  }

  async getClassReportCards(classroomId: string, term: Term, academicYearId?: string, requester?: any) {
    await this.assertCanTeachClass(classroomId, requester);
    let yrId = academicYearId;
    if (!yrId) {
      const yr = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      yrId = yr?.id;
    }

    const cards = await this.prisma.reportCard.findMany({
      where: { classroomId, term, academicYearId: yrId, ...(Object.keys(GradesService.pupilFilter(requester)).length ? { student: { enrollments: { some: { classroomId, ...GradesService.pupilFilter(requester) } } } } : {}) },
      include: {
        student: true,
        classroom: true,
      },
      orderBy: { rank: 'asc' },
    });
    const tied = yrId ? await this.exAequo(classroomId, term, yrId) : new Set<string>();
    return cards.map((card) => ({ ...card, exAequo: tied.has(card.id) }));
  }
}
