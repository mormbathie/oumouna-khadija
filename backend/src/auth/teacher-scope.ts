import { Prisma } from '@prisma/client';

/** Classes taught by this account: as the main teacher or as one of the co-teachers. */
export function taughtBy(email: string): Prisma.ClassroomWhereInput {
  const match = { email: { equals: String(email || ''), mode: 'insensitive' as const } };
  return { OR: [{ teacher: { is: match } }, { coTeachers: { some: { user: match } } }] };
}

/** Select to load with a classroom so `teaches` can be checked in memory. */
export const teacherEmails = {
  teacher: { select: { email: true } },
  coTeachers: { select: { user: { select: { email: true } } } },
} as const;

export function teaches(classroom: { teacher?: { email: string } | null; coTeachers?: { user: { email: string } }[] } | null | undefined, email?: string) {
  const wanted = String(email || '').toLowerCase();
  if (!wanted || !classroom) return false;
  return classroom.teacher?.email?.toLowerCase() === wanted || Boolean(classroom.coTeachers?.some(row => row.user?.email?.toLowerCase() === wanted));
}

/** Holds a role, from the token roles or from the local account's role list. */
export const holdsRole = (user: { role?: string | null; roles?: string[] | null } | null | undefined, role: string) =>
  Boolean(user && (user.role === role || user.roles?.includes(role)));

/** Staff who clock in and out with a personal QR card: teachers and the oustaz of the Quran circles. */
export const CLOCKING_ROLES = ['ENSEIGNANT', 'OUSTAZ'] as const;
export const clocksIn = (user: { role?: string | null; roles?: string[] | null } | null | undefined) => CLOCKING_ROLES.some(role => holdsRole(user, role));
export const clockingStaffWhere = { OR: [{ role: { in: ['ENSEIGNANT', 'OUSTAZ'] as ('ENSEIGNANT' | 'OUSTAZ')[] } }, { roles: { hasSome: ['ENSEIGNANT', 'OUSTAZ'] } }] };

/** Roles that teach classes and mark them: teachers, and the oustaz who teach Arabic, Quran… in a class. */
export const TEACHING_ROLES = ['ENSEIGNANT', 'OUSTAZ'];
export const teachesClasses = (roles: string[] | null | undefined) => Boolean(roles?.some(role => TEACHING_ROLES.includes(String(role).toUpperCase())));
export const teacherAccountWhere = { OR: [{ role: { in: ['ENSEIGNANT', 'OUSTAZ'] as ('ENSEIGNANT' | 'OUSTAZ')[] } }, { roles: { hasSome: ['ENSEIGNANT', 'OUSTAZ'] } }] };

/** Roles that see every pupil of the school, with their family (administration). */
export const SCHOOL_WIDE_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE'];
/**
 * Holds a role that sees the whole school. Roles add up: a teacher (or oustaz, or parent) who is also
 * accountant sees everything the accountant sees; the narrower view of the other role never limits him.
 */
export const seesWholeSchool = (roles: string[] | null | undefined) => Boolean(roles?.some(role => SCHOOL_WIDE_ROLES.includes(String(role).toUpperCase())));
/** Parents, guardians and their phone numbers are for the administration only (admin, director, accountant), not for teachers. */
export const seesFamilies = seesWholeSchool;

/** Removes the family from a pupil record shown to a teacher. */
export function withoutFamily<T extends Record<string, any>>(student: T): T {
  return { ...student, parent: null, parentId: null, guardians: [] };
}

const sameEmail = (email: string | null | undefined) => ({ email: { equals: String(email || ''), mode: 'insensitive' as const } });

/**
 * Enrollments whose pupil this teacher sees through a class: in a class they teach, the whole class,
 * unless they lead a group of that class (girls / boys…): then only the pupils of their own group(s).
 */
export function pupilsTaughtBy(email: string | null | undefined): Prisma.EnrollmentWhereInput {
  const match = sameEmail(email);
  return {
    classroom: taughtBy(String(email || '')),
    OR: [
      { classroom: { groups: { none: { teacher: { is: match } } } } },
      { classGroup: { is: { teacher: { is: match } } } },
    ],
  };
}

/** Select to load with an enrollment so `teachesPupil` can be checked in memory. */
export const pupilTeacherEmails = {
  classroom: { select: { ...teacherEmails, groups: { select: { teacher: { select: { email: true } } } } } },
  classGroup: { select: { teacher: { select: { email: true } } } },
} as const;

type GroupTeacher = { teacher?: { email?: string | null } | null } | null | undefined;
type TaughtEnrollment = {
  classroom?: ({ teacher?: { email: string } | null; coTeachers?: { user: { email: string } }[]; groups?: GroupTeacher[] }) | null;
  classGroup?: GroupTeacher;
} | null | undefined;

/** True when this teacher sees the pupil of this enrollment (see `pupilsTaughtBy`). */
export function teachesPupil(enrollment: TaughtEnrollment, email?: string | null) {
  const wanted = String(email || '').toLowerCase();
  if (!wanted || !enrollment?.classroom || !teaches(enrollment.classroom, wanted)) return false;
  const mine = (group?: GroupTeacher) => String(group?.teacher?.email || '').toLowerCase() === wanted;
  if (!enrollment.classroom.groups?.some(mine)) return true;
  return mine(enrollment.classGroup);
}
