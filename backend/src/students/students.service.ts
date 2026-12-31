import { rankShown, schoolSettings } from '../settings/school-settings';
import { oustazCircles, oustazOnly } from '../auth/halkha-scope';
import { pupilTeacherEmails, pupilsTaughtBy, seesFamilies, seesWholeSchool, taughtBy, teacherEmails, teachesPupil, withoutFamily } from '../auth/teacher-scope';
import { placeInGroup } from '../classes/class-groups.service';
import { planeteFields } from './planete-fields';
import { findOrCreateParent } from '../parents/parent-identity';
import { syncOpenTuition } from '../finances/tuition-sync';
import { createMissingTuition } from '../finances/tuition-rules';
import { syncRegistrationInvoice } from '../finances/registration-sync';
import { applyYearDiscountToInvoices } from '../finances/tuition-discount';
import { feeBreakdown, schoolFees, schoolOptions, validatePersonalOptions, validateProgramAge, validateOptionsForClass, registrationAdjustment, registrationSnapshot } from '../school/school-options';
import { Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { DocumentsService } from '../documents/documents.service';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Gender, StudentStatus, InvoiceType, InvoiceStatus, PaymentMethod } from '@prisma/client';
import { ActingUser, actorStamp } from '../audit/actor';
import { randomUUID } from 'node:crypto';
import { normalizeEmail } from '../common/email';
import { cashDay, dayRange, openCashDay } from '../finances/cash-day';
import { quranCircleValue } from './quran-circles';
import { parentStudentScope } from '../auth/parent-scope';

@Injectable()
export class StudentsService {
  constructor(private prisma: PrismaService, private readonly documents: DocumentsService) {}

  async findAll(params: { classId?: string; quranCircle?: string; search?: string; status?: string; fullDay?: string }, requester: any) {
    const { classId, search, status, fullDay } = params;

    // A departure preserves the complete archive but removes the pupil from every active roster.
    // Departed pupils remain available from the dedicated "Départs et remboursements" register.
    const where: any = { departure: { is: null } };
    if (params.quranCircle !== undefined) {
      try { where.quranCircle = quranCircleValue(params.quranCircle); }
      catch (error: any) { throw new BadRequestException(error.message); }
    }
    if (fullDay !== undefined) {
      if (!['true', 'false'].includes(fullDay)) throw new BadRequestException('Filtre journée continue invalide.');
      where.fullDay = fullDay === 'true';
    }

    if (status) {
      where.status = status as StudentStatus;
    }

    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { matricule: { contains: search, mode: 'insensitive' } },
        { schoolMatricule: { contains: search, mode: 'insensitive' } },
        { quranCircle: { contains: search, mode: 'insensitive' } },
      ];
    }

    const roles: string[] = requester?.roles || [];
    // Roles add up: the teacher's, oustaz's or parent's narrower view only applies without an administration role.
    const wholeSchool = seesWholeSchool(roles);
    const isTeacher = roles.includes('ENSEIGNANT') && !wholeSchool;
    const isOustaz = oustazOnly(roles) && !wholeSchool;
    if (!wholeSchool && roles.includes('PARENT') && !isTeacher && !isOustaz) {
      where.AND = [...(where.AND || []), await parentStudentScope(this.prisma, requester)];
    } else if (isTeacher || isOustaz) {
      // Pupils of the teacher's classes, of the oustaz's halkhas, and their own children when they are parents too.
      const scopes: Prisma.StudentWhereInput[] = [];
      if (isTeacher && requester.email) {
        const assigned = await this.prisma.classroom.findMany({ where: taughtBy(requester.email), select: { id: true } });
        const classroomIds = assigned.map((item) => item.id);
        if (classId && !classroomIds.includes(classId) && !isOustaz) return [];
        // A teacher leading a group of the class (girls / boys…) sees only that group.
        if (classroomIds.length) scopes.push({ enrollments: { some: { ...pupilsTaughtBy(requester.email), classroomId: { in: classroomIds } } } });
      }
      // An Arabic teacher also sees the pupils of their Arabic classes, whatever their French class.
      if (requester.email && !classId) scopes.push({ arabicClass: { is: { academicYear: { isCurrent: true }, teacher: { is: { email: { equals: requester.email, mode: 'insensitive' } } } } } });
      // …and the teacher of a group of an Arabic class (girls / boys…) the pupils of that group.
      if (requester.email && !classId) scopes.push({ arabicGroup: { is: { arabicClass: { academicYear: { isCurrent: true } }, teacher: { is: { email: { equals: requester.email, mode: 'insensitive' } } } } } });
      if (isOustaz) {
        const circles = await oustazCircles(this.prisma, requester);
        // Pupils without a halkha too, so that the oustaz can bring them into his.
        if (circles.length) scopes.push({ OR: [{ quranCircle: { in: circles } }, { quranCircle: null }] });
      }
      const ownChildren = roles.includes('PARENT') && !classId ? await parentStudentScope(this.prisma, requester).catch(() => null) : null;
      if (ownChildren) scopes.push(ownChildren);
      if (!scopes.length) return [];
      where.AND = [...(where.AND || []), { OR: scopes }];
      if (classId) where.enrollments = { some: { classroomId: classId } };
    } else if (classId) {
      where.enrollments = { some: { classroomId: classId } };
    }

    const students = await this.prisma.student.findMany({
      where,
      include: {
        departure: true,
        parent: true,
        guardians: { include: { parent: true }, orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }] },
        enrollments: {
          where: { academicYear: { isCurrent: true } },
          include: {
            classroom: true,
            classGroup: { select: { id: true, name: true } },
            academicYear: true,
          },
          orderBy: { enrollmentDate: 'desc' },
          take: 1,
        },
        ...(!isTeacher && !isOustaz ? {
          invoices: {
            where: { cancelledAt: null },
            select: { amount: true, paidAmount: true, balance: true, status: true, discountAmount: true, academicYear: { select: { isCurrent: true } } },
          },
          tuitionDiscounts: { where: { academicYear: { isCurrent: true } }, select: { amount: true, type: true } },
        } : {}),
      },
      orderBy: { lastName: 'asc' },
    });
    if ((!isTeacher && !isOustaz) || seesFamilies(roles)) return students;
    // Teachers do not see the families, except their own children's when they are parents too.
    const own = roles.includes('PARENT') ? await this.ownChildIds(requester) : new Set<string>();
    return students.map(student => own.has(student.id) ? student : withoutFamily(student));
  }

  private async ownChildIds(requester: any) {
    const scope = await parentStudentScope(this.prisma, requester).catch(() => null);
    if (!scope) return new Set<string>();
    return new Set((await this.prisma.student.findMany({ where: scope, select: { id: true } })).map(row => row.id));
  }

  async findOne(id: string, requester: any) {
    const roles: string[] = requester?.roles || [];
    const isManager = roles.includes('ADMIN') || roles.includes('DIRECTEUR');
    const wholeSchool = seesWholeSchool(roles);
    const isTeacher = roles.includes('ENSEIGNANT') && !wholeSchool;
    const isOustaz = oustazOnly(roles) && !wholeSchool;
    const isParent = !wholeSchool && !isTeacher && !isOustaz && roles.includes('PARENT');
    const parentScope = isParent ? await parentStudentScope(this.prisma, requester) : null;
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: {
        departure: true,
        parent: { include: { ...((isManager || isParent) ? { documents: { orderBy: { createdAt: 'desc' as const } } } : {}) } },
        // The school office sees whether each parent or guardian already has a parents' space access.
        guardians: { include: { parent: (isManager || roles.includes('COMPTABLE')) && !isTeacher
          ? { include: { accounts: { select: { username: true, mustChangePassword: true }, orderBy: { createdAt: 'asc' as const }, take: 1 } } } : true },
          orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }] },
        ...((isManager || isParent) ? { documents: { orderBy: { createdAt: 'desc' as const } } } : {}),
        enrollments: {
          include: { classroom: { include: { ...teacherEmails, groups: { select: { teacher: { select: { email: true } } } } } }, classGroup: { select: { id: true, name: true, teacher: { select: { email: true } } } }, academicYear: true },
          orderBy: [{ academicYear: { isCurrent: 'desc' } }, { academicYear: { startDate: 'desc' } }],
        },
        arabicClass: { select: { id: true, name: true, level: true, academicYear: { select: { isCurrent: true } }, teacher: { select: { email: true, firstName: true, lastName: true } } } },
        arabicGroup: { select: { id: true, name: true, arabicClass: { select: { academicYear: { select: { isCurrent: true } } } }, teacher: { select: { email: true, firstName: true, lastName: true } } } },
        ...(!isTeacher && !isOustaz ? {
          invoices: { include: { payments: true }, orderBy: { createdAt: 'desc' } },
          tuitionDiscounts: { where: { academicYear: { isCurrent: true } } },
        } : {}),
        grades: {
          include: { subject: true },
          orderBy: { date: 'desc' },
        },
        reportCards: {
          include: { classroom: true },
          orderBy: { term: 'asc' },
        },
        attendances: {
          include: { classroom: { select: { name: true } } },
          orderBy: { date: 'desc' },
          take: 30,
        },
      },
    });

    if (!student) {
      throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);
    }

    if (parentScope && !(await this.prisma.student.count({ where: { AND: [{ id }, parentScope] } }))) {
      throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);
    }
    if ((isTeacher || isOustaz) && !(await this.staffReaches(student, roles, isOustaz, requester))) {
      throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);
    }
    if (isParent) {
      const { rankShownUpTo } = await schoolSettings(this.prisma);
      for (const card of student.reportCards) if (!rankShown(card.rank, rankShownUpTo)) card.rank = null;
    }
    if (roles.includes('COMPTABLE') && !isManager) {
      delete (student as any).documents;
      if (student.parent) delete (student.parent as any).documents;
    }

    const hideFamily = (isTeacher || isOustaz) && !seesFamilies(roles) && !(roles.includes('PARENT') && await this.ownChild(id, requester));
    const [attendanceGroups, actionHistory] = await Promise.all([this.prisma.attendance.groupBy({
      by: ['status'],
      where: { studentId: id },
      _count: { _all: true },
    }), (!isTeacher && !isParent && !isOustaz) ? this.prisma.businessAudit.findMany({
      where: { entityId: id, action: { in: ['STUDENT_CREATED', 'STUDENT_UPDATED', 'STUDENT_DEPARTED', 'STUDENT_QURAN_CIRCLE_ASSIGNED'] } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }) : Promise.resolve([])]);
    const attendanceSummary = {
      total: attendanceGroups.reduce((sum, group) => sum + group._count._all, 0),
      present: attendanceGroups.find((group) => group.status === 'PRESENT')?._count._all || 0,
      absent: attendanceGroups.find((group) => group.status === 'ABSENT')?._count._all || 0,
      late: attendanceGroups.find((group) => group.status === 'LATE')?._count._all || 0,
      excused: attendanceGroups.find((group) => group.status === 'EXCUSED')?._count._all || 0,
    };
    return { ...(hideFamily ? withoutFamily(student) : student), actionHistory, attendanceSummary, calculatedFees: student.enrollments[0] ? feeBreakdown({ ...student, registrationKind: student.enrollments[0].registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW' }, student.enrollments[0].classroom) : null };
  }

  /** A teacher reaches the pupils of their classes, an oustaz those of his halkhas, a parent their own children. */
  private async staffReaches(student: { id: string; quranCircle?: string | null; enrollments: { classroom: any; classGroup?: any }[]; arabicClass?: { academicYear?: { isCurrent: boolean } | null; teacher?: { email?: string | null } | null } | null; arabicGroup?: { arabicClass?: { academicYear?: { isCurrent: boolean } | null } | null; teacher?: { email?: string | null } | null } | null }, roles: string[], isOustaz: boolean, requester: any) {
    if (roles.includes('ENSEIGNANT') && student.enrollments.some((item) => teachesPupil(item as any, requester.email))) return true;
    // The teacher of the pupil's Arabic class (this year).
    const arabicTeacher = String(student.arabicClass?.teacher?.email || '').toLowerCase();
    if (student.arabicClass?.academicYear?.isCurrent && arabicTeacher && arabicTeacher === String(requester.email || '').toLowerCase()) return true;
    // The teacher of the pupil's group in that Arabic class.
    const groupTeacher = String(student.arabicGroup?.teacher?.email || '').toLowerCase();
    if (student.arabicGroup?.arabicClass?.academicYear?.isCurrent && groupTeacher && groupTeacher === String(requester.email || '').toLowerCase()) return true;
    if (isOustaz && student.quranCircle && (await oustazCircles(this.prisma, requester)).includes(student.quranCircle)) return true;
    return roles.includes('PARENT') && await this.ownChild(student.id, requester);
  }

  private async ownChild(id: string, requester: any) {
    const scope = await parentStudentScope(this.prisma, requester).catch(() => null);
    return Boolean(scope && await this.prisma.student.count({ where: { AND: [{ id }, scope] } }));
  }

  async getPhoto(id: string, requester: any) {
    const roles: string[] = requester?.roles || [];
    const wholeSchool = seesWholeSchool(roles);
    const isTeacher = roles.includes('ENSEIGNANT') && !wholeSchool;
    const isOustaz = oustazOnly(roles) && !wholeSchool;
    const scannerOnly = roles.includes('CONTROLEUR_PRESENCE') &&
      !roles.some((role) => ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT'].includes(role));

    const student = await this.prisma.student.findUnique({
      where: { id },
      select: {
        id: true,
        quranCircle: true,
        parent: { select: { email: true } },
        enrollments: {
          select: pupilTeacherEmails,
        },
        arabicClass: { select: { academicYear: { select: { isCurrent: true } }, teacher: { select: { email: true } } } },
        arabicGroup: { select: { arabicClass: { select: { academicYear: { select: { isCurrent: true } } } }, teacher: { select: { email: true } } } },
      },
    });
    if (!student) throw new NotFoundException('Élève introuvable.');

    if (!scannerOnly && !wholeSchool && roles.includes('PARENT') && !isTeacher && !isOustaz &&
        !(await this.prisma.student.count({ where: { AND: [{ id }, await parentStudentScope(this.prisma, requester)] } }))) {
      throw new NotFoundException('Élève introuvable.');
    }
    if (!scannerOnly && (isTeacher || isOustaz) && !(await this.staffReaches(student, roles, isOustaz, requester))) {
      throw new NotFoundException('Élève introuvable.');
    }
    return this.documents.studentPhoto(id);
  }

  private async findDuplicates(tx: Prisma.TransactionClient, data: any) {
    const name = (value: string) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
    const phone = (value: string) => String(value || '').replace(/\D/g, '').replace(/^(00221|221)(?=\d{9}$)/, '');
    const birth = new Date(data.dateOfBirth);
    if (!Number.isFinite(birth.getTime())) throw new BadRequestException('Date de naissance invalide.');
    const from = new Date(birth.toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const to = new Date(from.getTime() + 86400000);
    const candidates = await tx.student.findMany({
      where: { dateOfBirth: { gte: from, lt: to } },
      include: { parent: { select: { id: true, phone: true } } },
    });
    const chosenParent = data.parentId ? await tx.parent.findUnique({ where: { id: data.parentId }, select: { phone: true } }) : null;
    const parentPhone = phone(chosenParent?.phone || data.parentData?.phone);
    return candidates.filter(row => name(row.firstName) === name(data.firstName) && name(row.lastName) === name(data.lastName) &&
      (data.parentId ? row.parentId === data.parentId || (!!parentPhone && phone(row.parent?.phone || '') === parentPhone)
        : parentPhone ? phone(row.parent?.phone || '') === parentPhone : !row.parentId))
      .map(row => ({ id: row.id, matricule: row.matricule, firstName: row.firstName, lastName: row.lastName }));
  }

  async create(data: {
    ien?: string | null;
    birthCertificate?: boolean;
    repeating?: boolean;
    firstName: string;
    lastName: string;
    gender: Gender;
    dateOfBirth: string | Date;
    placeOfBirth?: string;
    address?: string;
    bloodGroup?: string;
    photoUrl?: string;
    schoolMatricule?: string;
    schoolEntryDate?: string | Date;
    classroomId?: string;
    academicYearId?: string;
    parentId?: string;
    parentData?: {
      firstName: string;
      lastName: string;
      phone: string;
      email?: string;
      relation?: string;
      address?: string;
      profession?: string;
    };
    guardians?: Array<{ parentId?: string; relation?: string; data?: { firstName: string; lastName?: string; phone: string; email?: string; relation?: string; address?: string; profession?: string } }>;
    generateInvoice?: boolean;
    supplies?: boolean;
    fullDay?: boolean;
    transportZone?: number | null;
    karate?: boolean;
    eveningClasses?: boolean;
    hairCare?: boolean;
    pharmacyKit?: boolean;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    healthNotes?: string;
    schoolItemsProvided?: string;
    originClass?: string;
    quranLevel?: string;
    quranCircle?: string;
    isBoarder?: boolean;
    duplicateOverrideReason?: string;
    registrationKind?: 'NEW' | 'RENEWAL';
    /** 'IMPORT': brought in from another file (one summary notification instead of one per pupil). */
    source?: 'IMPORT';
    /** Pupil entered late in the application: at school since this day (administrator and director). */
    presentSince?: string;
  }, actor: ActingUser) {
    const author = actorStamp(actor);
    const schoolMatricule = String(data.schoolMatricule || '').trim() || null;
    const schoolEntryDate = this.schoolEntryDate(data.schoolEntryDate, data.dateOfBirth);
    const registrationKind: 'NEW' | 'RENEWAL' = data.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW';
    let quranCircle: string | null | undefined;
    try { quranCircle = quranCircleValue(data.quranCircle); }
    catch (error: any) { throw new BadRequestException(error.message); }
    if (data.isBoarder !== undefined && typeof data.isBoarder !== 'boolean') throw new BadRequestException('Régime (interne / externe) invalide.');
    if (schoolMatricule && schoolMatricule.length > 100) throw new BadRequestException('Le matricule école ne peut pas dépasser 100 caractères.');
    if (String(data.originClass || '').trim().length > 400) throw new BadRequestException('La classe d’origine ne peut pas dépasser 400 caractères.');
    if (String(data.quranLevel || '').trim().length > 400) throw new BadRequestException('Le niveau du Coran ne peut pas dépasser 400 caractères.');
    const options = schoolOptions(data as any);
    const selectedClass = data.classroomId ? await this.prisma.classroom.findUnique({ where: { id: data.classroomId }, include: { academicYear: true } }) : null;
    if (data.classroomId && !selectedClass) throw new BadRequestException('Classe sélectionnée introuvable.');
    // "Present at school since": checked before anything is created.
    let presentSince: Date | null = null;
    if (data.presentSince) {
      if (!(actor?.roles || []).some(role => ['ADMIN', 'DIRECTEUR'].includes(role))) throw new ForbiddenException('Seuls l’administrateur et le directeur peuvent indiquer une présence antérieure.');
      if (!selectedClass) throw new BadRequestException('Choisissez la classe pour indiquer depuis quand l’élève est présent.');
      const text = String(data.presentSince);
      presentSince = new Date(`${text}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(presentSince.getTime()) || presentSince.toISOString().slice(0, 10) !== text) throw new BadRequestException('« Présent à l’école depuis » : date invalide (AAAA-MM-JJ).');
      if (text > new Date().toISOString().slice(0, 10)) throw new BadRequestException('« Présent à l’école depuis » ne peut pas être dans le futur.');
      if (text < selectedClass.academicYear.startDate.toISOString().slice(0, 10) || presentSince > selectedClass.academicYear.endDate) throw new BadRequestException(`« Présent à l’école depuis » doit être dans l’année scolaire ${selectedClass.academicYear.name}.`);
      if (data.academicYearId && data.academicYearId !== selectedClass.academicYearId) throw new BadRequestException('La classe ne correspond pas à l’année scolaire choisie.');
      if (!selectedClass.academicYear.isCurrent) throw new BadRequestException('« Présent à l’école depuis » concerne l’année scolaire en cours.');
    }
    validateProgramAge(selectedClass?.program, data.dateOfBirth);
    validateOptionsForClass(options, selectedClass);
    validatePersonalOptions({ ...options, gender: data.gender });
    const studentId = await this.prisma.$transaction(async (tx) => {
    // Generate matricule
    // Serialize registration numbering; deletion must never reuse a matricule.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261007)`;
    if (schoolMatricule && await tx.student.findFirst({ where: { schoolMatricule: { equals: schoolMatricule, mode: 'insensitive' } }, select: { id: true } })) {
      throw new ConflictException('Ce matricule historique est déjà attribué à un autre élève.');
    }
    const duplicates = await this.findDuplicates(tx, data);
    const reason = data.duplicateOverrideReason?.trim();
    if (duplicates.length && (!reason || reason.length < 10 || reason.length > 1000)) {
      throw new ConflictException({ message: 'Un dossier similaire existe déjà. Vérifiez le matricule avant de poursuivre. Pour un homonyme, indiquez un motif de dérogation (10 à 1 000 caractères).', duplicates });
    }
    const records = await tx.student.findMany({ select: { matricule: true } });
    const currentYear = new Date().getFullYear();
    const maximum = Math.max(0, ...records.map(row => { const match = row.matricule.match(new RegExp(`^OK-${currentYear}-(\\d+)$`)); return match ? Number(match[1]) : 0; }));
    const counter = await tx.registrationCounter.findUnique({ where: { year: currentYear } });
    const nextNumber = Math.max(maximum, counter?.value || 0) + 1;
    await tx.registrationCounter.upsert({ where: { year: currentYear }, update: { value: nextNumber }, create: { year: currentYear, value: nextNumber } });
    const matricule = `OK-${currentYear}-${String(nextNumber).padStart(4, '0')}`;

    let parentId = data.parentId;
    const guardianRows: Array<{ parentId: string; relation: string }> = [];

    for (const guardian of data.guardians || []) {
      let guardianParentId = guardian.parentId;
      if (!guardianParentId && guardian.data?.firstName?.trim() && guardian.data?.phone?.trim()) {
        const relation = guardian.relation || guardian.data.relation || 'Guardian';
        const parent = await findOrCreateParent(tx, { ...guardian.data, lastName: guardian.data.lastName?.trim() || data.lastName.trim(), relation, email: normalizeEmail(guardian.data.email) } as any);
        guardianParentId = parent.id;
      }
      if (guardianParentId && !guardianRows.some(row => row.parentId === guardianParentId)) {
        guardianRows.push({ parentId: guardianParentId, relation: guardian.relation || guardian.data?.relation || 'Guardian' });
      }
    }

    // Create parent if new parent data provided
    if (!parentId && data.parentData && data.parentData.firstName && data.parentData.phone) {
      const parent = await findOrCreateParent(tx, { ...data.parentData, email: normalizeEmail(data.parentData.email) });
      parentId = parent.id;
    }
    if (parentId && !guardianRows.some(row => row.parentId === parentId)) {
      guardianRows.unshift({ parentId, relation: data.parentData?.relation || 'Parent' });
    }
    if (!parentId && guardianRows.length) parentId = guardianRows[0].parentId;
    if (!parentId) throw new BadRequestException('Renseignez au moins un père, une mère ou un tuteur légal.');

    // Create student
    const student = await tx.student.create({
      data: {
        ...options,
        matricule,
        schoolMatricule,
        schoolEntryDate,
        duplicateOverrideReason: duplicates.length ? reason : null,
        firstName: data.firstName,
        lastName: data.lastName,
        gender: data.gender,
        dateOfBirth: new Date(data.dateOfBirth),
        placeOfBirth: data.placeOfBirth,
        ...planeteFields(data),
        originClass: data.originClass?.trim() || null,
        quranLevel: data.quranLevel?.trim() || null,
        quranCircle: quranCircle ?? null,
        isBoarder: data.isBoarder === true,
        address: data.address,
        bloodGroup: data.bloodGroup,
        photoUrl: data.photoUrl,
        parentId,
        createdById: author.id,
        createdByName: author.name,
        createdByRole: author.role,
      },
      include: { parent: true },
    });
    if (guardianRows.length) await tx.studentGuardian.createMany({ data: guardianRows.map((guardian, index) => ({ studentId: student.id, parentId: guardian.parentId, relation: guardian.relation, isPrimary: index === 0 })) });

    // Handle Enrollment if classroomId provided
    if (data.classroomId) {
      let academicYearId = data.academicYearId;
      if (!academicYearId) {
        const currentYearRecord = await tx.academicYear.findFirst({
          where: { isCurrent: true },
        });
        academicYearId = currentYearRecord?.id;
      }

      if (academicYearId) {
        await tx.enrollment.create({
          data: {
            studentId: student.id,
            classroomId: data.classroomId,
            academicYearId,
            status: 'REGISTERED',
            registrationKind,
            ...(presentSince ? { enrollmentDate: presentSince } : {}),
            registeredById: author.id,
            registeredByName: author.name,
            registeredByRole: author.role,
          },
        });
        // A class shared by groups (girls / boys…): the new pupil joins the group of their sex.
        await placeInGroup(tx, student.id, academicYearId);

        // Generate Registration invoice if requested
        if (data.generateInvoice !== false) {
          const classroom = await tx.classroom.findUnique({
            where: { id: data.classroomId },
          });

          if (classroom) {
            const billingProfile = { ...student, registrationKind };
            await tx.invoice.create({
              data: {
                invoiceNumber: `FAC-${currentYear}-${randomUUID().toUpperCase()}`,
                studentId: student.id,
                academicYearId,
                title: `${registrationKind === 'RENEWAL' ? 'Réinscription' : 'Inscription'} - ${classroom.name}`,
                type: InvoiceType.REGISTRATION,
                registrationOptions: registrationSnapshot(billingProfile),
                amount: schoolFees(billingProfile, classroom).registrationFee,
                paidAmount: 0,
                balance: schoolFees(billingProfile, classroom).registrationFee,
                dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000), // in 15 days
                status: InvoiceStatus.UNPAID,
                createdById: author.id,
                createdByName: author.name,
                createdByRole: author.role,
              },
            });
          }
        }
      }
    }

    // Present before being saved: the monthly invoices since that day, up to the current month.
    let lateMonths: { billingMonth: string; amount: number }[] = [];
    if (presentSince && data.classroomId) {
      const created = await createMissingTuition(tx, { studentId: student.id, author });
      lateMonths = created.created.map(row => ({ billingMonth: row.billingMonth, amount: row.amount }));
    }
    await tx.businessAudit.create({ data: {
      action: 'STUDENT_CREATED', entityId: student.id,
      actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ matricule: student.matricule, schoolEntryDate: student.schoolEntryDate, classroomId: data.classroomId || null, ...(data.source === 'IMPORT' ? { imported: true } : {}),
        ...(presentSince ? { presentSince: presentSince.toISOString().slice(0, 10), lateMonths } : {}) }),
    } });
    if (duplicates.length) await tx.businessAudit.create({ data: {
      action: 'STUDENT_DUPLICATE_OVERRIDE', entityId: student.id,
      actorId: author.id, actorName: author.name, actorRole: author.role,
      reason, details: JSON.stringify({ existingIds: duplicates.map(row => row.id) }),
    } });
    return student.id;
    });

    return this.findOne(studentId, { roles: ['ADMIN', 'DIRECTEUR'] });
  }

  async quote(data: any) {
    const classroom = await this.prisma.classroom.findUnique({ where: { id: data.classroomId || '' } });
    if (!classroom) throw new BadRequestException('Choisissez une classe.');
    const options = schoolOptions(data);
    validateOptionsForClass(options, classroom);
    const requestedKind = data.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW';
    const gender = ['MALE', 'FEMALE'].includes(data.gender) ? data.gender : undefined;
    const requestedBoarder = typeof data.isBoarder === 'boolean' ? data.isBoarder : undefined;
    const fees = feeBreakdown({ ...options, gender, isBoarder: requestedBoarder ?? false, registrationKind: requestedKind }, classroom);
    if (!data.studentId) return fees;
    const current = await this.prisma.student.findUnique({ where: { id: data.studentId }, include: {
      enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, include: { classroom: true } },
    } });
    if (!current) throw new NotFoundException('Élève introuvable.');
    const enrollment = current.enrollments[0];
    const invoices = enrollment ? await this.prisma.invoice.findMany({ where: { studentId: current.id, academicYearId: enrollment.academicYearId, type: InvoiceType.REGISTRATION, cancelledAt: null } }) : [];
    if (invoices.length > 1) throw new BadRequestException('Plusieurs factures d’inscription existent : faites vérifier le dossier.');
    const invoice = invoices[0];
    const registrationKind = data.registrationKind === 'RENEWAL' ? 'RENEWAL' : enrollment?.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW';
    const currentFees = feeBreakdown({ ...options, gender: gender ?? current.gender, isBoarder: requestedBoarder ?? current.isBoarder, registrationKind }, classroom);
    const currentProfile = { ...current, registrationKind: enrollment?.registrationKind === 'RENEWAL' ? 'RENEWAL' as const : 'NEW' as const };
    const adjustment = enrollment && invoice ? registrationAdjustment(currentProfile, { ...currentProfile, ...options, isBoarder: requestedBoarder ?? current.isBoarder, registrationKind }, enrollment.classroom, classroom, invoice) : null;
    const projectedAmount = adjustment ? adjustment.registrationFee - Number(invoice?.discountAmount || 0) : null;
    return { ...currentFees, projectedAmount, paidAmount: invoice?.paidAmount ?? null,
      projectedBalance: projectedAmount === null ? null : Math.max(0, projectedAmount - (invoice?.paidAmount || 0)) };
  }

  async assignQuranCircle(data: { studentIds: string[]; quranCircle?: string | null }, actor: ActingUser) {
    if (!Array.isArray(data.studentIds)) throw new BadRequestException('Sélection d’élèves invalide.');
    const studentIds = [...new Set(data.studentIds.map(id => String(id || '').trim()).filter(Boolean))];
    if (!studentIds.length) throw new BadRequestException('Sélectionnez au moins un élève.');
    if (studentIds.length > 500) throw new BadRequestException('Vous ne pouvez pas modifier plus de 500 élèves à la fois.');
    let quranCircle: string | null;
    try { quranCircle = quranCircleValue(data.quranCircle ?? null) ?? null; }
    catch (error: any) { throw new BadRequestException(error.message); }
    const author = actorStamp(actor);
    return this.prisma.$transaction(async tx => {
      const students = await tx.student.findMany({
        where: { id: { in: studentIds }, departure: { is: null } },
        select: { id: true, quranCircle: true },
      });
      if (students.length !== studentIds.length) {
        throw new BadRequestException('Un ou plusieurs élèves sont introuvables ou ont quitté l’établissement. Actualisez la liste.');
      }
      if (oustazOnly(actor?.roles)) {
        // An oustaz manages his own halkhas: he brings in pupils without a halkha and takes his out.
        const circles = await oustazCircles(this.prisma, actor);
        if (quranCircle && !circles.includes(quranCircle)) throw new ForbiddenException('Cette halkha ne vous est pas attribuée.');
        if (students.some(student => student.quranCircle && !circles.includes(student.quranCircle))) {
          throw new ForbiddenException('Un des élèves est dans la halkha d’un autre oustaz : demandez à la direction.');
        }
      }
      const changed = students.filter(student => student.quranCircle !== quranCircle);
      if (changed.length) {
        await tx.student.updateMany({ where: { id: { in: changed.map(student => student.id) } }, data: { quranCircle, updatedById: author.id, updatedByName: author.name } });
        await tx.businessAudit.createMany({ data: changed.map(student => ({
          action: 'STUDENT_QURAN_CIRCLE_ASSIGNED', entityId: student.id,
          actorId: author.id, actorName: author.name, actorRole: author.role,
          details: JSON.stringify({ previousQuranCircle: student.quranCircle, quranCircle }),
        })) });
      }
      return { selectedCount: studentIds.length, updatedCount: changed.length, quranCircle };
    });
  }

  async applyRegistrationDiscount(studentId: string, data: { invoiceId?: string; amount?: number; type?: string; reason?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const amount = Number(data.amount);
    if (!Number.isInteger(amount) || amount < 0) throw new BadRequestException('Le montant de la réduction doit être un nombre entier positif ou zéro.');
    const type = String(data.type || '').trim();
    if (amount > 0 && !['DISCOUNT', 'SOCIAL_CASE', 'STAFF_CHILD_NP', 'STAFF_CHILD_P'].includes(type)) throw new BadRequestException('Choisissez un type de réduction valide.');
    const reason = String(data.reason || '').trim();
    if (reason.length > 1000) throw new BadRequestException('Le motif ne peut pas dépasser 1 000 caractères.');
    if (!data.invoiceId) throw new BadRequestException('Facture d’inscription manquante.');

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE id = ${data.invoiceId} FOR UPDATE`);
      const invoice = await tx.invoice.findFirst({ where: { id: data.invoiceId, studentId, type: { in: [InvoiceType.REGISTRATION, InvoiceType.TUITION] }, cancelledAt: null } });
      if (!invoice) throw new NotFoundException('Facture d’inscription ou de mensualité introuvable.');
      if (Number(invoice.discountRefundedAmount || 0) > 0) throw new BadRequestException('Cette réduction ne peut plus être modifiée car le remboursement au parent a déjà été enregistré.');
      const previousDiscount = Number(invoice.discountAmount || 0);
      const grossAmount = Number(invoice.grossAmount ?? invoice.amount + previousDiscount);
      if (amount > grossAmount) throw new BadRequestException('La réduction ne peut pas dépasser le montant normal de la facture.');
      const netAmount = grossAmount - amount;
      const balance = Math.max(0, netAmount - invoice.paidAmount);
      const refundDue = Math.max(0, invoice.paidAmount - netAmount);
      await tx.invoice.update({ where: { id: invoice.id }, data: {
        grossAmount, amount: netAmount, balance,
        discountAmount: amount,
        discountType: amount ? type : null,
        discountReason: amount ? reason : null,
        discountApprovedAt: amount ? new Date() : null,
        discountApprovedById: amount ? author.id : null,
        discountApprovedByName: amount ? author.name : null,
        discountRefundDue: refundDue,
        status: balance === 0 ? InvoiceStatus.PAID : invoice.paidAmount > 0 ? InvoiceStatus.PARTIAL : InvoiceStatus.UNPAID,
      } });
      await tx.businessAudit.create({ data: {
        action: amount ? `${invoice.type}_DISCOUNT_APPROVED` : `${invoice.type}_DISCOUNT_REMOVED`, entityId: invoice.id,
        actorId: author.id, actorName: author.name, actorRole: author.role, reason: reason || (amount ? null : 'Réduction retirée par le directeur.'),
        details: JSON.stringify({ studentId, invoiceNumber: invoice.invoiceNumber, grossAmount, previousDiscount, discountAmount: amount, netAmount, refundDue, type: amount ? type : null }),
      } });
    });
    return this.findOne(studentId, { roles: ['ADMIN', 'DIRECTEUR'] });
  }

  /** Discount for the whole current school year on every monthly invoice (amount 0 removes it). */
  async setTuitionDiscount(studentId: string, data: { amount?: number; type?: string; reason?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const amount = Number(data?.amount);
    if (!Number.isInteger(amount) || amount < 0) throw new BadRequestException('Le montant de la réduction doit être un nombre entier positif ou zéro.');
    const type = String(data?.type || '').trim();
    if (amount > 0 && !['DISCOUNT', 'SOCIAL_CASE', 'STAFF_CHILD_NP', 'STAFF_CHILD_P'].includes(type)) throw new BadRequestException('Choisissez un type de réduction valide.');
    const reason = String(data?.reason || '').trim();
    if (reason.length > 1000) throw new BadRequestException('Le motif ne peut pas dépasser 1 000 caractères.');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`);
      const enrollment = await tx.enrollment.findFirst({ where: { studentId, academicYear: { isCurrent: true } }, include: { academicYear: true } });
      if (!enrollment) throw new BadRequestException('L’élève n’est pas inscrit pour l’année en cours.');
      const academicYearId = enrollment.academicYearId;
      const previous = await tx.tuitionDiscount.findUnique({ where: { studentId_academicYearId: { studentId, academicYearId } } });
      if (!amount && !previous) throw new BadRequestException('Cet élève n’a pas de réduction annuelle.');
      const discount = amount
        ? await tx.tuitionDiscount.upsert({ where: { studentId_academicYearId: { studentId, academicYearId } }, create: { studentId, academicYearId, amount, type, reason: reason || null, approvedById: author.id, approvedByName: author.name }, update: { amount, type, reason: reason || null, source: 'MANUAL', approvedById: author.id, approvedByName: author.name } })
        : (await tx.tuitionDiscount.delete({ where: { id: previous!.id } }), null);
      const applied = await applyYearDiscountToInvoices(tx, { studentId, academicYearId, discount });
      await tx.businessAudit.create({ data: {
        action: amount ? 'TUITION_YEAR_DISCOUNT_SET' : 'TUITION_YEAR_DISCOUNT_REMOVED', entityId: studentId,
        actorId: author.id, actorName: author.name, actorRole: author.role, reason: reason || (amount ? null : 'Réduction annuelle retirée par la direction.'),
        details: JSON.stringify({ academicYear: enrollment.academicYear.name, previousAmount: previous?.amount ?? 0, amount, type: amount ? type : null, changedInvoices: applied.changed, keptInvoices: applied.kept }),
      } });
      return applied;
    }, { timeout: 30000 });
    return { ...(await this.findOne(studentId, { roles: ['ADMIN', 'DIRECTEUR'] })), tuitionDiscountResult: result };
  }

  async refundRegistrationDiscount(studentId: string, data: { invoiceId?: string; refundedOn?: string; paymentMethod?: PaymentMethod; recipient?: string; requestKey?: string }, actor: ActingUser) {
    if (!actor?.roles?.some(role => ['COMPTABLE', 'ADMIN'].includes(role))) throw new ForbiddenException('Cette action est réservée au comptable ou à l’administrateur.');
    const author = actorStamp(actor);
    const invoiceId = String(data.invoiceId || '').trim();
    const recipient = String(data.recipient || '').trim();
    const requestKey = String(data.requestKey || '').trim();
    const refundedOnText = String(data.refundedOn || '').trim();
    if (!invoiceId) throw new BadRequestException('Facture d’inscription manquante.');
    if (recipient.length < 2 || recipient.length > 150) throw new BadRequestException('Le bénéficiaire doit contenir entre 2 et 150 caractères.');
    if (requestKey.length < 16 || requestKey.length > 80) throw new BadRequestException('Référence de demande invalide.');
    dayRange(refundedOnText);
    if (refundedOnText > cashDay(new Date())) throw new BadRequestException('La date ne peut pas être future.');
    if (!Object.values(PaymentMethod).includes(data.paymentMethod as PaymentMethod)) throw new BadRequestException('Mode de remboursement invalide.');
    const refundedOn = new Date(refundedOnText + 'T00:00:00Z');

    await this.prisma.$transaction(async tx => {
      await openCashDay(tx, refundedOnText);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Invoice" WHERE id = ${invoiceId} FOR UPDATE`);
      const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, studentId, type: { in: [InvoiceType.REGISTRATION, InvoiceType.TUITION] }, cancelledAt: null }, include: { payments: { where: { cancelledAt: null }, include: { refunds: true }, orderBy: { paymentDate: 'asc' } } } });
      if (!invoice) throw new NotFoundException('Facture d’inscription ou de mensualité introuvable.');
      const alreadyRefunded = Number(invoice.discountRefundedAmount || 0);
      const remaining = Number(invoice.discountRefundDue || 0) - alreadyRefunded;
      if (remaining <= 0) throw new BadRequestException('Aucun remboursement de réduction n’est en attente.');
      if (await tx.refund.findFirst({ where: { requestKey: { startsWith: requestKey + '-' } } })) throw new ConflictException('Cette remise au parent a déjà été enregistrée.');
      let toAllocate = remaining;
      let index = 0;
      const createdIds: string[] = [];
      for (const payment of invoice.payments) {
        if (cashDay(payment.paymentDate) > refundedOnText) continue;
        const refunded = payment.refunds.reduce((sum, item) => sum + item.amount, 0);
        const amount = Math.min(toAllocate, payment.amount - refunded);
        if (amount <= 0) continue;
        const refund = await tx.refund.create({ data: {
          paymentId: payment.id, amount, refundedOn, paymentMethod: data.paymentMethod as PaymentMethod,
          reason: `Remboursement de la réduction ${invoice.invoiceNumber}`, recipient,
          mode: 'REFUND_RECORDED', requestKey: `${requestKey}-${index++}`,
          refundNumber: 'REM-' + refundedOnText.slice(0, 4) + '-' + randomUUID().toUpperCase(),
          actorId: author.id, actorName: author.name, actorRole: author.role,
        } });
        createdIds.push(refund.id);
        toAllocate -= amount;
        if (toAllocate === 0) break;
      }
      if (toAllocate > 0) throw new BadRequestException('Les paiements encaissés ne permettent pas de rembourser la totalité du trop-perçu.');
      await tx.invoice.update({ where: { id: invoice.id }, data: { discountRefundedAmount: alreadyRefunded + remaining, discountRefundedAt: refundedOn, discountRefundedById: author.id, discountRefundedByName: author.name } });
      await tx.businessAudit.create({ data: { action: `${invoice.type}_DISCOUNT_REFUNDED`, entityId: invoice.id, actorId: author.id, actorName: author.name, actorRole: author.role,
        reason: `Trop-perçu remis à ${recipient}.`, details: JSON.stringify({ studentId, invoiceNumber: invoice.invoiceNumber, amount: remaining, refundedOn: refundedOnText, paymentMethod: data.paymentMethod, refundIds: createdIds }) } });
    }, { timeout: 15000 });
    return this.findOne(studentId, { roles: ['COMPTABLE'] });
  }

  async update(id: string, data: any, actor: ActingUser) {
    const author = actorStamp(actor);
    const existing = await this.prisma.student.findUnique({ where: { id }, select: { id: true, parentId: true, dateOfBirth: true, enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, select: { academicYearId: true, classroom: { select: { id: true, name: true, level: true, program: true, registrationFee: true, monthlyTuition: true } } } } } });
    if (!existing) throw new NotFoundException(`Élève avec l'ID ${id} non trouvé`);

    const nextClass = data.classroomId ? await this.prisma.classroom.findUnique({ where: { id: data.classroomId }, select: { program: true } }) : null;
    if (data.classroomId && !nextClass) throw new BadRequestException('Classe sélectionnée introuvable.');
    validateProgramAge(nextClass?.program || existing.enrollments[0]?.classroom?.program, data.dateOfBirth || existing.dateOfBirth);
    const studentData: any = schoolOptions(data);
    studentData.updatedById = author.id;
    studentData.updatedByName = author.name;
    for (const field of ['firstName', 'lastName', 'gender', 'placeOfBirth', 'address', 'bloodGroup', 'status', 'photoUrl']) {
      if (data[field] !== undefined) studentData[field] = data[field];
    }
    for (const field of ['originClass', 'quranLevel']) {
      if (data[field] !== undefined) {
        const value = String(data[field] || '').trim();
        if (value.length > 400) throw new BadRequestException(`${field === 'originClass' ? 'La classe d’origine' : 'Le niveau du Coran'} ne peut pas dépasser 400 caractères.`);
        studentData[field] = value || null;
      }
    }
    if (data.isBoarder !== undefined) {
      if (typeof data.isBoarder !== 'boolean') throw new BadRequestException('Régime (interne / externe) invalide.');
      studentData.isBoarder = data.isBoarder;
    }
    if (data.quranCircle !== undefined) {
      try { studentData.quranCircle = quranCircleValue(data.quranCircle); }
      catch (error: any) { throw new BadRequestException(error.message); }
    }
    if (data.schoolMatricule !== undefined) {
      const value = String(data.schoolMatricule || '').trim();
      if (value.length > 100) throw new BadRequestException('Le matricule école ne peut pas dépasser 100 caractères.');
      if (value && await this.prisma.student.findFirst({ where: { id: { not: id }, schoolMatricule: { equals: value, mode: 'insensitive' } }, select: { id: true } })) {
        throw new ConflictException('Ce matricule historique est déjà attribué à un autre élève.');
      }
      studentData.schoolMatricule = value || null;
    }
    if (data.dateOfBirth !== undefined) studentData.dateOfBirth = new Date(data.dateOfBirth);
    // PLANETE 3: IEN, birth certificate provided, repeating this year.
    Object.assign(studentData, planeteFields(data));
    if (data.schoolEntryDate !== undefined) studentData.schoolEntryDate = this.schoolEntryDate(data.schoolEntryDate, data.dateOfBirth || existing.dateOfBirth);

    if (Object.keys(studentData).length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${id} FOR UPDATE`);
        const current = await tx.student.findUnique({ where: { id }, include: { enrollments: { where: { academicYear: { isCurrent: true } }, take: 1, include: { classroom: true } } } });
        if (!current) throw new NotFoundException('Élève introuvable.');
        if (await tx.studentDeparture.findUnique({ where: { studentId: id } })) throw new BadRequestException('Ce dossier est conservé après un départ et ne peut plus être modifié ici.');
        const enrollment = current.enrollments[0];
        const classroom = data.classroomId ? await tx.classroom.findUnique({ where: { id: data.classroomId } }) : enrollment?.classroom;
        const registrationKind = data.registrationKind === 'RENEWAL' ? 'RENEWAL' : enrollment?.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW';
        const currentProfile = { ...current, registrationKind: enrollment?.registrationKind === 'RENEWAL' ? 'RENEWAL' as const : 'NEW' as const };
        const next = { ...currentProfile, ...studentData, registrationKind };
        validatePersonalOptions(next);
        const billingChanged = Boolean(data.classroomId) || data.registrationKind !== undefined || ['eveningClasses','hairCare','pharmacyKit','isBoarder'].some(key => data[key] !== undefined && (current[key] || false) !== (next[key] || false));
        if (billingChanged) validateOptionsForClass(next, classroom);
        if (billingChanged && enrollment && classroom) {
          await syncRegistrationInvoice(tx, { studentId: id, academicYearId: enrollment.academicYearId, current: currentProfile, next, previousClass: enrollment.classroom, classroom, strict: true });
        }
        if (data.parentData) {
          const parentData: any = {};
          for (const field of ['firstName', 'lastName', 'phone', 'email', 'address', 'profession', 'relation']) {
            if (data.parentData[field] !== undefined) {
              const value = typeof data.parentData[field] === 'string' ? data.parentData[field].trim() : data.parentData[field];
              if (['firstName', 'lastName', 'phone'].includes(field) && !value) continue;
              parentData[field] = value || null;
            }
          }
          if (current.parentId) {
            if (parentData.email !== undefined) parentData.email = normalizeEmail(parentData.email);
            await tx.parent.update({ where: { id: current.parentId }, data: parentData });
          } else if (parentData.firstName && parentData.phone) {
            if (parentData.email !== undefined) parentData.email = normalizeEmail(parentData.email);
            const parent = await findOrCreateParent(tx, parentData);
            studentData.parentId = parent.id;
          }
        }
        if (Array.isArray(data.guardians)) {
          const primaryParentId = studentData.parentId || current.parentId;
          const guardianRows: Array<{ parentId: string; relation: string; isPrimary: boolean }> = [];
          if (primaryParentId) guardianRows.push({ parentId: primaryParentId, relation: data.parentData?.relation || 'Parent', isPrimary: true });
          for (const guardian of data.guardians) {
            let guardianParentId = guardian.parentId;
            if (!guardianParentId && guardian.data?.firstName?.trim() && guardian.data?.phone?.trim()) {
              const relation = guardian.relation || guardian.data.relation || 'Guardian';
              const parent = await findOrCreateParent(tx, { ...guardian.data, lastName: guardian.data.lastName?.trim() || next.lastName, relation, email: normalizeEmail(guardian.data.email) } as any);
              guardianParentId = parent.id;
            }
            if (guardianParentId && !guardianRows.some(row => row.parentId === guardianParentId)) guardianRows.push({ parentId: guardianParentId, relation: guardian.relation || guardian.data?.relation || 'Guardian', isPrimary: false });
          }
          if (!guardianRows.length) throw new BadRequestException('Renseignez au moins un père, une mère ou un tuteur légal.');
          await tx.studentGuardian.deleteMany({ where: { studentId: id } });
          await tx.studentGuardian.createMany({ data: guardianRows.map(row => ({ ...row, studentId: id })) });
        }

        await tx.student.update({ where: { id }, data: studentData });
        // A day pupil no longer occupies a boarding bed.
        if (studentData.isBoarder === false) await tx.boardingBed.updateMany({ where: { studentId: id }, data: { studentId: null, assignedAt: null } });
        if ((data.classroomId || data.registrationKind !== undefined) && classroom) {
          await tx.enrollment.upsert({ where: { studentId_academicYearId: { studentId: id, academicYearId: classroom.academicYearId } },
            update: { classroomId: classroom.id, registrationKind, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role },
            create: { studentId: id, classroomId: classroom.id, academicYearId: classroom.academicYearId, registrationKind, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role } });
          await placeInGroup(tx, id, classroom.academicYearId);
        }
        // Monthly options (transport, canteen, snack…) or a class change also reprice the open monthly invoices.
        const monthlyKeys = ['transportZone', 'supplies', 'eveningClasses', 'hairCare', 'pharmacyKit', 'karate', 'gender', 'isBoarder'] as const;
        const monthlyChanged = (Boolean(data.classroomId) && data.classroomId !== enrollment?.classroomId)
          || monthlyKeys.some(key => data[key] !== undefined && ((current as any)[key] || null) !== ((next as any)[key] || null));
        if (monthlyChanged && classroom) {
          await syncOpenTuition(tx, { studentId: id, academicYearId: classroom.academicYearId, profile: next, classroom, actor: author,
            ...(data.classroomId && data.classroomId !== enrollment?.classroomId ? { classroomName: classroom.name } : {}),
            reason: 'Mensualité recalculée après modification des options, du régime ou de la classe de l’élève.' });
        }
        await tx.businessAudit.create({ data: {
          action: 'STUDENT_UPDATED', entityId: id,
          actorId: author.id, actorName: author.name, actorRole: author.role,
          details: JSON.stringify({ fields: Object.keys(data).filter(key => !['parentData', 'guardians'].includes(key)), parentUpdated: Boolean(data.parentData), guardiansUpdated: Array.isArray(data.guardians) }),
        } });
      });
    }

    return this.findOne(id, { roles: ['ADMIN', 'DIRECTEUR'] });
  }

  async enroll(data: { studentId: string; classroomId: string; academicYearId: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${data.studentId} FOR UPDATE`);
      const [student, classroom] = await Promise.all([
        tx.student.findUnique({ where: { id: data.studentId }, select: { dateOfBirth: true, karate: true, fullDay: true, supplies: true } }),
        tx.classroom.findUnique({ where: { id: data.classroomId } }),
      ]);
      if (!student || !classroom) throw new NotFoundException('Élève ou classe introuvable.');
      if (classroom.academicYearId !== data.academicYearId) throw new BadRequestException('La classe ne correspond pas à l’année scolaire.');
      validateProgramAge(classroom.program, student.dateOfBirth);
      validateOptionsForClass(student, classroom);
      if (await tx.studentDeparture.findUnique({ where: { studentId: data.studentId } })) throw new BadRequestException('Cet élève a quitté l’établissement.');
      const enrollment = await tx.enrollment.upsert({
        where: { studentId_academicYearId: { studentId: data.studentId, academicYearId: data.academicYearId } },
        update: { classroomId: data.classroomId, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role },
        create: { ...data, status: 'REGISTERED', registeredById: author.id, registeredByName: author.name, registeredByRole: author.role },
      });
      await placeInGroup(tx, data.studentId, data.academicYearId);
      return enrollment;
    });
  }

  /**
   * Administrator-only permanent deletion of a pupil and everything attached to it (enrolments,
   * invoices, payments, refunds, grades, attendance, documents). Past cash totals change: the
   * administrator must retype the matricule and give a reason; a summary stays in the audit log.
   */
  async remove(id: string, input: { confirmMatricule?: string; reason?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    if (author.role !== 'ADMIN') throw new ForbiddenException('Seul l’administrateur peut supprimer un dossier élève.');
    const reason = String(input?.reason || '').trim();
    if (reason.length < 10 || reason.length > 1000) throw new BadRequestException('Indiquez le motif de la suppression (10 à 1 000 caractères).');
    const storageKeys = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Student" WHERE id = ${id} FOR UPDATE`);
      const student = await tx.student.findUnique({ where: { id }, include: {
        documents: { select: { storageKey: true } },
        invoices: { select: { id: true, invoiceNumber: true, amount: true, paidAmount: true, payments: { select: { id: true, paymentNumber: true, amount: true, cancelledAt: true } } } },
        enrollments: { select: { classroom: { select: { name: true } }, academicYear: { select: { name: true } } } },
      } });
      if (!student) throw new NotFoundException('Élève introuvable.');
      if (String(input?.confirmMatricule || '').trim().toUpperCase() !== student.matricule.toUpperCase()) {
        throw new BadRequestException('Le matricule saisi ne correspond pas à ce dossier. Suppression annulée.');
      }
      const invoiceIds = student.invoices.map(invoice => invoice.id);
      const paymentIds = student.invoices.flatMap(invoice => invoice.payments.map(payment => payment.id));
      const refunds = await tx.refund.findMany({ where: { paymentId: { in: paymentIds } }, select: { refundNumber: true, amount: true } });
      // Rows protected by "Restrict" relations or without a database link to the pupil go first.
      await tx.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.studentDeparture.deleteMany({ where: { studentId: id } });
      await tx.paymentInstallment.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
      await tx.paymentReminder.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
      await tx.whatsAppMessageLog.deleteMany({ where: { studentId: id } });
      await tx.student.delete({ where: { id } });
      const activePayments = student.invoices.flatMap(invoice => invoice.payments).filter(payment => !payment.cancelledAt);
      await tx.businessAudit.create({ data: {
        action: 'STUDENT_DELETED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role, reason,
        details: JSON.stringify({
          matricule: student.matricule, name: `${student.firstName} ${student.lastName}`,
          enrollments: student.enrollments.map(row => `${row.academicYear.name} ${row.classroom.name}`),
          invoices: student.invoices.map(invoice => ({ number: invoice.invoiceNumber, amount: invoice.amount, paid: invoice.paidAmount })),
          payments: student.invoices.flatMap(invoice => invoice.payments).map(payment => ({ number: payment.paymentNumber, amount: payment.amount, cancelled: Boolean(payment.cancelledAt) })),
          refunds, totalPaidRemoved: activePayments.reduce((sum, payment) => sum + payment.amount, 0),
        }),
      } });
      return student.documents.map(document => document.storageKey);
    }, { timeout: 30000 });
    // Files are removed only after the database deletion succeeded.
    await this.documents.removeStoredFiles(storageKeys).catch(() => undefined);
    return { id, deleted: true };
  }

  private schoolEntryDate(value: string | Date | undefined, birthValue: string | Date) {
    if (value === undefined || value === null || value === '') return null;
    const entry = new Date(String(value).slice(0, 10) + 'T00:00:00.000Z');
    const birth = new Date(birthValue);
    const today = new Date();
    const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    if (!Number.isFinite(entry.getTime())) throw new BadRequestException('Date d’entrée dans l’établissement invalide.');
    if (entry > todayUtc) throw new BadRequestException('La date d’entrée dans l’établissement ne peut pas être future.');
    if (Number.isFinite(birth.getTime()) && entry < birth) throw new BadRequestException('La date d’entrée dans l’établissement ne peut pas précéder la naissance.');
    return entry;
  }
}
