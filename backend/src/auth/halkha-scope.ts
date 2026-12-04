import { QURAN_CIRCLES } from '../students/quran-circles';

type Reader = { user: { findFirst: (args: any) => Promise<any> } };

/** An oustaz limited to his halkhas: the role without a role that already sees every pupil. */
export const oustazOnly = (roles: string[] | null | undefined) =>
  Boolean(roles?.includes('OUSTAZ') && !roles.some(role => ['ADMIN', 'DIRECTEUR'].includes(role)));

/** Halkhas assigned to this account (empty when none). */
export async function oustazCircles(prisma: Reader, requester: any): Promise<string[]> {
  if (!requester?.userId) return [];
  const account = await prisma.user.findFirst({ where: { keycloakId: String(requester.userId) }, select: { quranCircles: { select: { circle: true } } } });
  return ((account?.quranCircles || []) as { circle: string }[]).map(row => row.circle).filter(circle => (QURAN_CIRCLES as readonly string[]).includes(circle));
}

/** Checks and normalizes a list of halkhas sent from the users page. */
export function validCircles(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !(QURAN_CIRCLES as readonly string[]).includes(item))) {
    throw new Error('Halkha coranique invalide.');
  }
  return [...new Set(value as string[])];
}
