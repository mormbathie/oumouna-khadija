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

/** Parents, guardians and their phone numbers are for the administration only (admin, director, accountant), not for teachers. */
export const seesFamilies = (roles: string[] | null | undefined) => Boolean(roles?.some(role => ['ADMIN', 'DIRECTEUR', 'COMPTABLE'].includes(role)));

/** Removes the family from a pupil record shown to a teacher. */
export function withoutFamily<T extends Record<string, any>>(student: T): T {
  return { ...student, parent: null, parentId: null, guardians: [] };
}
