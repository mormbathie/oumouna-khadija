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
