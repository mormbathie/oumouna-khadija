import { pupilsTaughtBy, seesFamilies, seesWholeSchool, taughtBy, teacherAccountWhere, teaches, teachesClasses } from '../auth/teacher-scope';
import { PROGRAMS, LEVELS, schoolFees, optionTariffs } from '../school/school-options';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { ActingUser, actorStamp } from '../audit/actor';

@Injectable()
export class ClassesService {
  constructor(private prisma: PrismaService, private readonly users: UsersService) {}

  private pedagogicalOrder<T extends { level: string; name?: string }>(classes: T[]) {
    const levels = ['TPS', 'PS', 'MS', 'GS', 'CI', 'CP', 'CE1', 'CE2', 'CM1', 'CM2'];
    return classes.sort((a, b) => {
      const left = levels.indexOf(String(a.level).toUpperCase());
      const right = levels.indexOf(String(b.level).toUpperCase());
      return (left < 0 ? 999 : left) - (right < 0 ? 999 : right) || String(a.name || '').localeCompare(String(b.name || ''), 'fr');
    });
  }

  async findAll(requester?: any) {
    const roles: string[] = requester?.roles || [];
    // Roles add up: the accountant sees every class even when he also teaches.
    const managesAll = seesWholeSchool(roles);
    const teacher = teachesClasses(roles) && !managesAll;
    if (roles.includes('CONTROLEUR_PRESENCE') && !managesAll) {
      // The attendance officer sees every class (name and size); when he also teaches, his own classes in full.
      const all = await this.prisma.classroom.findMany({
        where: { academicYear: { isCurrent: true } },
        select: {
          id: true,
          name: true,
          level: true,
          academicYear: { select: { id: true, name: true } },
          _count: { select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' } } } } },
        },
        orderBy: { level: 'asc' },
      });
      const own = teacher ? await this.teacherClasses(requester) : [];
      return this.pedagogicalOrder(all.map(classroom => own.find(item => item.id === classroom.id) || classroom));
    }
    if (teacher) return this.pedagogicalOrder(await this.teacherClasses(requester));
    return this.allClasses();
  }

  /** Current-year classes taught by this account (main teacher or co-teacher). */
  private async teacherClasses(requester: any) {
      if (!requester.email) return [];
      const assignedClasses = await this.prisma.classroom.findMany({
        where: { academicYear: { isCurrent: true }, ...taughtBy(requester.email) },
        include: {
          academicYear: true,
          teacher: { select: { id: true, firstName: true, lastName: true, email: true } },
          coTeachers: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
          // In a class shared by groups, the teacher counts the pupils of their own group.
          _count: { select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' }, ...pupilsTaughtBy(requester.email) } } } },
          groups: { where: { teacher: { is: { email: { equals: requester.email, mode: 'insensitive' } } } }, select: { id: true, name: true } },
        },
        orderBy: { level: 'asc' },
      });
      return assignedClasses.map(classroom => ({ ...classroom, effectiveRegistrationFee: schoolFees({}, classroom).registrationFee }));
  }

  private async allClasses() {
    const classrooms = await this.prisma.classroom.findMany({
      where: { academicYear: { isCurrent: true } },
      include: {
        academicYear: true,
        teacher: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        coTeachers: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
        groups: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, teacher: { select: { firstName: true, lastName: true } }, _count: { select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' } } } } } } },
        _count: {
          select: { enrollments: { where: { status: 'REGISTERED', student: { status: 'ACTIVE' } } } },
        },
      },
      orderBy: { level: 'asc' },
    });
    return this.pedagogicalOrder(classrooms.map(classroom => ({ ...classroom, effectiveRegistrationFee: schoolFees({}, classroom).registrationFee })));
  }

  async currentYear() { return this.prisma.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true } }); }

  async findOne(id: string, requester?: any) {
    const roles: string[] = requester?.roles || [];
    const isTeacher = teachesClasses(roles) && !seesWholeSchool(roles);
    const classroom = await this.prisma.classroom.findUnique({
      where: { id },
      include: {
        academicYear: true,
        teacher: true,
        coTeachers: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
        enrollments: {
          // A teacher leading a group of the class (girls / boys…) sees only that group.
          ...(isTeacher ? { where: pupilsTaughtBy(requester?.email) } : {}),
          include: {
            classGroup: { select: { id: true, name: true } },
            student: {
              include: {
                // Teachers see their pupils, not the families' contacts.
                ...(isTeacher && !seesFamilies(roles) ? {} : {
                  parent: true,
                  guardians: { include: { parent: true }, orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }] },
                }),
              },
            },
          },
        },
      },
    });

    if (!classroom) {
      throw new NotFoundException(`Classe avec l'ID ${id} non trouvée`);
    }
    if (isTeacher && !teaches(classroom, requester.email)) {
      throw new NotFoundException(`Classe avec l'ID ${id} non trouvée`);
    }

    return { ...classroom, effectiveRegistrationFee: schoolFees({}, classroom).registrationFee };
  }

  async getTeachers() {
    // Sync existing Keycloak accounts so teachers can be assigned immediately. Matched on the account
    // itself, not on the e-mail: a teacher created without an e-mail (placeholder address) is listed too.
    const keycloakUsers = await this.users.findAll();
    const activeTeachers = new Map(keycloakUsers
      .filter((user) => user.enabled && (user.roles.includes('ENSEIGNANT') || user.roles.includes('OUSTAZ')))
      .map((user) => [user.id, user.email || ''] as const));
    if (activeTeachers.size === 0) return [];
    const teachers = await this.prisma.user.findMany({
      where: { ...teacherAccountWhere, keycloakId: { in: [...activeTeachers.keys()] } },
      select: { id: true, keycloakId: true, username: true, firstName: true, lastName: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    // Real e-mail only (empty for a placeholder): the list then shows the username instead.
    return teachers.map(({ keycloakId, ...teacher }) => ({ ...teacher, email: activeTeachers.get(keycloakId) || '' }));
  }

  async updateFees(rows: Array<{ id: string; registrationFee: number; reenrollmentFee: number; monthlyTuition: number }>) {
    if (!Array.isArray(rows) || rows.length === 0) throw new BadRequestException('Aucun tarif à enregistrer.');
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new BadRequestException('Une classe est présente plusieurs fois.');
    for (const row of rows) {
      if (!row?.id || ['registrationFee', 'reenrollmentFee', 'monthlyTuition'].some(field => {
        const value = Number(row[field as keyof typeof row]);
        return !Number.isFinite(value) || value < 0 || !Number.isInteger(value);
      })) throw new BadRequestException('Les tarifs doivent être des montants entiers positifs ou nuls.');
    }
    const current = await this.prisma.classroom.findMany({
      where: { id: { in: rows.map(row => row.id) }, academicYear: { isCurrent: true } },
      select: { id: true },
    });
    if (current.length !== rows.length) throw new BadRequestException('Une classe ne fait pas partie de l’année scolaire courante.');
    await this.prisma.$transaction(rows.map(row => this.prisma.classroom.update({
      where: { id: row.id },
      data: {
        registrationFee: Number(row.registrationFee),
        reenrollmentFee: Number(row.reenrollmentFee),
        monthlyTuition: Number(row.monthlyTuition),
      },
    })));
    return this.findAll({ roles: ['ADMIN'] });
  }

  async create(data: {
    name: string;
    level: string;
    capacity?: number;
    monthlyTuition?: number;
    registrationFee?: number;
    reenrollmentFee?: number;
    academicYearId?: string;
    teacherId?: string;
    program?: string;
  }, options: { inheritAmounts?: boolean } = {}) {
    if (typeof data.name !== 'string' || !data.name.trim()) throw new BadRequestException('Le nom de la classe est obligatoire.');
    if (!LEVELS.includes(data.level)) throw new BadRequestException('Niveau invalide.');
    if (data.program && !PROGRAMS.includes(data.program)) throw new BadRequestException('Formule scolaire invalide.');
    for (const field of ['capacity','monthlyTuition','registrationFee','reenrollmentFee'] as const) if (data[field] !== undefined && (!Number.isFinite(data[field]) || data[field]! < (field === 'capacity' ? 1 : 0) || (field === 'capacity' && !Number.isInteger(data[field])))) throw new BadRequestException('Tarif ou effectif invalide.');
    const academicYear = data.academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: data.academicYearId } })
      : await this.getOrCreateCurrentAcademicYear();

    if (!academicYear) {
      throw new NotFoundException('Année scolaire introuvable');
    }

    if (options.inheritAmounts) {
      const select = { monthlyTuition: true, registrationFee: true, reenrollmentFee: true };
      const sameLevel = { academicYearId: academicYear.id, level: data.level };
      const source = (data.program ? await this.prisma.classroom.findFirst({ where: { ...sameLevel, program: data.program }, orderBy: { name: 'asc' }, select }) : null)
        ?? await this.prisma.classroom.findFirst({ where: sameLevel, orderBy: { name: 'asc' }, select });
      if (source) data = { ...data, ...source };
    }
    return this.prisma.classroom.create({
      data: {
        name: data.name.trim(),
        level: data.level,
        program: data.program || null,
        capacity: data.capacity ?? 30,
        monthlyTuition: data.monthlyTuition ?? 25000,
        registrationFee: data.registrationFee ?? (data.level === 'CI' ? optionTariffs.elementaryRegistration : 50000),
        reenrollmentFee: data.reenrollmentFee ?? (['PS', 'MS', 'GS'].includes(data.level) ? 43000 : 60000),
        academicYearId: academicYear.id,
        teacherId: data.teacherId,
      },
      include: { academicYear: true, teacher: true },
    });
  }

  private async getOrCreateCurrentAcademicYear() {
    const currentYear = await this.prisma.academicYear.findFirst({
      where: { isCurrent: true },
      orderBy: { startDate: 'desc' },
    });

    if (currentYear) {
      return currentYear;
    }

    const today = new Date();
    const startYear = today.getMonth() >= 8 ? today.getFullYear() : today.getFullYear() - 1;
    const name = String(startYear) + '-' + String(startYear + 1);

    return this.prisma.academicYear.upsert({
      where: { name },
      update: { isCurrent: true },
      create: {
        name,
        startDate: new Date(Date.UTC(startYear, 8, 1)),
        endDate: new Date(Date.UTC(startYear + 1, 5, 30)),
        isCurrent: true,
      },
    });
  }

  async update(id: string, data: any) {
    const classroom = await this.prisma.classroom.findUnique({ where: { id }, select: { id: true } });
    if (!classroom) throw new NotFoundException('Classe introuvable.');
    const update: any = {};
    if (data.name !== undefined) {
      if (typeof data.name !== 'string' || !data.name.trim()) throw new BadRequestException('Le nom de la classe est obligatoire.');
      update.name = data.name.trim();
    }
    if (data.level !== undefined) {
      if (!LEVELS.includes(data.level)) throw new BadRequestException('Niveau invalide.');
      update.level = data.level;
    }
    for (const field of ['capacity', 'monthlyTuition', 'registrationFee', 'reenrollmentFee'] as const) {
      if (data[field] !== undefined) {
        const value = Number(data[field]);
        if (!Number.isFinite(value) || value < (field === 'capacity' ? 1 : 0) || (field === 'capacity' && !Number.isInteger(value))) {
          throw new BadRequestException(`${field} est invalide.`);
        }
        update[field] = value;
      }
    }
    if (data.program !== undefined) {
      if (data.program !== null && !PROGRAMS.includes(data.program)) throw new BadRequestException('Formule scolaire invalide.');
      update.program = data.program;
    }
    if (data.teacherId !== undefined) {
      if (data.teacherId) {
        const teacher = await this.prisma.user.findFirst({ where: { id: data.teacherId, ...teacherAccountWhere }, select: { id: true } });
        if (!teacher) throw new BadRequestException('Enseignant introuvable.');
      }
      update.teacherId = data.teacherId || null;
    }
    if (data.coTeacherIds !== undefined) {
      if (!Array.isArray(data.coTeacherIds) || data.coTeacherIds.length > 20 || data.coTeacherIds.some((value: unknown) => typeof value !== 'string' || !value)) {
        throw new BadRequestException('Liste des professeurs invalide.');
      }
      const ids = [...new Set<string>(data.coTeacherIds)];
      const found = await this.prisma.user.count({ where: { id: { in: ids }, ...teacherAccountWhere } });
      if (found !== ids.length) throw new BadRequestException('Un des professeurs est introuvable.');
      return this.prisma.$transaction(async tx => {
        await tx.classroomTeacher.deleteMany({ where: { classroomId: id, userId: { notIn: ids } } });
        for (const userId of ids) {
          await tx.classroomTeacher.upsert({ where: { classroomId_userId: { classroomId: id, userId } }, update: {}, create: { classroomId: id, userId } });
        }
        return tx.classroom.update({ where: { id }, data: update });
      });
    }
    return this.prisma.classroom.update({
      where: { id },
      data: update,
    });
  }

  async getAcademicYears() {
    return this.prisma.academicYear.findMany({
      orderBy: { startDate: 'desc' },
    });
  }

  async getSubjects() {
    const subjects = await this.prisma.subject.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    // By level in school order (PS … CM2, other levels after, all-levels subjects last), then bulletin order, then name.
    const rank = (level: string | null) => {
      if (!level) return LEVELS.length + 1;
      const index = LEVELS.indexOf(level.trim().toUpperCase());
      return index < 0 ? LEVELS.length : index;
    };
    return subjects.sort((a, b) => rank(a.level) - rank(b.level)
      || (a.level || '').localeCompare(b.level || '', 'fr', { numeric: true })
      || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fr'));
  }

  private subjectFields(data: SubjectInput, creating: boolean) {
    const out: any = {};
    if (creating || data.name !== undefined) {
      if (!String(data.name ?? '').trim()) throw new BadRequestException('Le nom de la matière est obligatoire.');
      out.name = String(data.name).trim();
    }
    if (creating || data.code !== undefined) {
      if (!String(data.code ?? '').trim()) throw new BadRequestException('Le code de la matière est obligatoire.');
      out.code = String(data.code).trim().toUpperCase();
    }
    if (creating || data.coefficient !== undefined) {
      const coefficient = Number(data.coefficient ?? 1);
      if (!Number.isFinite(coefficient) || coefficient <= 0) throw new BadRequestException('Coefficient invalide : il doit être supérieur à 0.');
      out.coefficient = coefficient;
    }
    if (creating || data.maxScore !== undefined) {
      const maxScore = Number(data.maxScore ?? 20);
      if (data.maxScore === null || data.maxScore === '' as any || !Number.isFinite(maxScore) || maxScore <= 0) throw new BadRequestException('Barème invalide : la matière doit être notée sur un nombre supérieur à 0 (ex. 20 ou 40).');
      if (maxScore > 1000) throw new BadRequestException('Barème trop élevé (1000 au maximum).');
      out.maxScore = maxScore;
    }
    if (creating || data.sortOrder !== undefined) {
      const sortOrder = Number(data.sortOrder ?? 0);
      if (!Number.isInteger(sortOrder) || Math.abs(sortOrder) > 10000) throw new BadRequestException('Ordre sur le bulletin invalide : nombre entier attendu.');
      out.sortOrder = sortOrder;
    }
    if (creating || data.level !== undefined) out.level = String(data.level ?? '').trim() || null;
    if (creating || data.domain !== undefined) out.domain = String(data.domain ?? '').trim() || null;
    if (creating || data.nameFr !== undefined) {
      const nameFr = String(data.nameFr ?? '').trim().replace(/\s+/g, ' ');
      if (nameFr.length > 120) throw new BadRequestException('Nom en français trop long (120 caractères au plus).');
      out.nameFr = nameFr || null;
    }
    if (creating || data.track !== undefined) {
      const track = String(data.track ?? 'FR').trim().toUpperCase() || 'FR';
      if (!['FR', 'AR'].includes(track)) throw new BadRequestException('Type de matière invalide : français (FR) ou arabe (AR).');
      out.track = track;
    }
    return out;
  }

  private async assertCodeFree(code: string | undefined, exceptId?: string) {
    if (!code) return;
    const taken = await this.prisma.subject.findUnique({ where: { code }, select: { id: true, name: true } });
    if (taken && taken.id !== exceptId) throw new ConflictException(`Le code « ${code} » est déjà utilisé par la matière « ${taken.name} ». Choisissez un autre code.`);
  }

  private async saveSubject(run: () => Promise<any>, code?: string) {
    try { return await run(); } catch (error: any) {
      if (error?.code === 'P2002') throw new ConflictException(`Le code « ${code} » est déjà utilisé par une autre matière. Choisissez un autre code.`);
      throw error;
    }
  }

  async createSubject(data: SubjectInput) {
    const fields = this.subjectFields(data, true);
    await this.assertCodeFree(fields.code);
    return this.saveSubject(() => this.prisma.subject.create({ data: fields }), fields.code);
  }

  async updateSubject(id: string, data: SubjectInput) {
    const subject = await this.prisma.subject.findUnique({ where: { id }, select: { id: true } });
    if (!subject) throw new NotFoundException('Matière introuvable.');
    const fields = this.subjectFields(data, false);
    await this.assertCodeFree(fields.code, id);
    return this.saveSubject(() => this.prisma.subject.update({ where: { id }, data: fields }), fields.code);
  }

  /**
   * Deletes a subject. With grades, refused unless withGrades is confirmed (its grades are deleted with it).
   * Recorded in the audit log.
   */
  async deleteSubject(id: string, withGrades: boolean, actor: ActingUser) {
    const author = actorStamp(actor);
    const subject = await this.prisma.subject.findUnique({ where: { id } });
    if (!subject) throw new NotFoundException('Matière introuvable.');
    const grades = await this.prisma.grade.count({ where: { subjectId: id } });
    if (grades && !withGrades) {
      throw new ConflictException({ message: `La matière ${subject.name} a déjà ${grades} note(s). La supprimer effacera aussi ces notes : confirmez la suppression des notes pour continuer.`, grades });
    }
    await this.prisma.$transaction(async (tx) => {
      if (grades) await tx.grade.deleteMany({ where: { subjectId: id } });
      await tx.subject.delete({ where: { id } });
      await tx.businessAudit.create({ data: { action: 'SUBJECT_DELETED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ name: subject.name, code: subject.code, maxScore: subject.maxScore, level: subject.level, gradesDeleted: grades }) } });
    });
    return { deleted: true, gradesDeleted: grades,
      message: `Matière ${subject.name} supprimée${grades ? ` avec ses ${grades} note(s) : pensez à recalculer les bulletins concernés` : ''}.` };
  }
}

export interface SubjectInput {
  name?: string; code?: string; coefficient?: number; level?: string | null;
  maxScore?: number | null; domain?: string | null; sortOrder?: number;
  /** French name shown next to the Arabic name on the Arabic report cards (empty: usual translation). */
  nameFr?: string | null;
  /** FR (French class) or AR (marked in the pupil's Arabic class). */
  track?: string;
}
