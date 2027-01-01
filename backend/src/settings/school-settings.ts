import { BadRequestException } from '@nestjs/common';

/**
 * School settings chosen by the direction (Renseignements de l'école → Réglages):
 *  - rankShownUpTo: report cards show the pupil's rank only up to this rank (5: 1st to 5th; 0: every rank);
 *  - arabicOrder: order of the Arabic subjects on the Arabic report cards (Islamic studies first), one
 *    entry per line, alternative names separated by « / » (e.g. « العقيدة / التوحيد »); subjects not
 *    listed come after, in their usual order;
 *  - apeBoardersOnly: only the parents of boarders contribute to the parents' association;
 *  - arabicShowFrench: the Arabic report cards also show each subject's name in French, next to the Arabic name.
 */
export type SchoolSettings = { rankShownUpTo: number; arabicOrder: string[]; apeBoardersOnly: boolean; arabicShowFrench: boolean };

export const DEFAULT_SCHOOL_SETTINGS: SchoolSettings = {
  rankShownUpTo: 5,
  arabicOrder: ['القرآن', 'العقيدة / التوحيد', 'الحديث', 'العبادات / الفقه', 'السيرة'],
  apeBoardersOnly: true,
  arabicShowFrench: false,
};
const KEYS = { rankShownUpTo: 'reportCards.rankShownUpTo', arabicOrder: 'reportCards.arabicOrder', apeBoardersOnly: 'ape.boardersOnly', arabicShowFrench: 'reportCards.arabicShowFrench' } as const;

type Db = { appSetting: { findMany(args: any): Promise<{ key: string; value: string }[]>; upsert(args: any): Promise<unknown> } };

export async function schoolSettings(db: Db): Promise<SchoolSettings> {
  const rows = await db.appSetting.findMany({ where: { key: { in: Object.values(KEYS) } } });
  const value = (key: string) => rows.find(row => row.key === key)?.value;
  const settings = { ...DEFAULT_SCHOOL_SETTINGS };
  const rank = Number(value(KEYS.rankShownUpTo));
  if (value(KEYS.rankShownUpTo) !== undefined && Number.isInteger(rank) && rank >= 0) settings.rankShownUpTo = rank;
  try {
    const order = JSON.parse(value(KEYS.arabicOrder) ?? 'null');
    if (Array.isArray(order)) settings.arabicOrder = order.map(String).filter(Boolean);
  } catch { /* default order */ }
  if (value(KEYS.apeBoardersOnly) !== undefined) settings.apeBoardersOnly = value(KEYS.apeBoardersOnly) === 'true';
  if (value(KEYS.arabicShowFrench) !== undefined) settings.arabicShowFrench = value(KEYS.arabicShowFrench) === 'true';
  return settings;
}

/** Checks and saves the settings given; returns what changed (for the audit log). */
export async function saveSchoolSettings(db: Db, input: Partial<Record<keyof SchoolSettings, unknown>>, authorName: string) {
  const changes: Record<string, string> = {};
  if (input.rankShownUpTo !== undefined) {
    const rank = Number(input.rankShownUpTo);
    if (!Number.isInteger(rank) || rank < 0 || rank > 100) throw new BadRequestException('Rang affiché : un nombre de 0 (tous les rangs) à 100.');
    changes[KEYS.rankShownUpTo] = String(rank);
  }
  if (input.arabicOrder !== undefined) {
    const lines = (Array.isArray(input.arabicOrder) ? input.arabicOrder : String(input.arabicOrder ?? '').split('\n'))
      .map(line => String(line).trim().replace(/\s+/g, ' ')).filter(Boolean);
    if (lines.length > 40 || lines.some(line => line.length > 120)) throw new BadRequestException('Ordre des matières d’arabe : 40 lignes au plus, 120 caractères par ligne.');
    changes[KEYS.arabicOrder] = JSON.stringify(lines);
  }
  if (input.apeBoardersOnly !== undefined) {
    if (typeof input.apeBoardersOnly !== 'boolean') throw new BadRequestException('Cotisation APE : indiquez oui ou non.');
    changes[KEYS.apeBoardersOnly] = String(input.apeBoardersOnly);
  }
  if (input.arabicShowFrench !== undefined) {
    if (typeof input.arabicShowFrench !== 'boolean') throw new BadRequestException('Noms français sur les bulletins d’arabe : indiquez oui ou non.');
    changes[KEYS.arabicShowFrench] = String(input.arabicShowFrench);
  }
  if (!Object.keys(changes).length) throw new BadRequestException('Aucun réglage à enregistrer.');
  for (const [key, value] of Object.entries(changes)) {
    await db.appSetting.upsert({ where: { key }, create: { key, value, updatedByName: authorName }, update: { value, updatedByName: authorName } });
  }
  return changes;
}

/** Whether a rank is printed on a report card (and shown to parents). */
export const rankShown = (rank: number | null | undefined, upTo: number) => Boolean(rank) && (upTo === 0 || (rank as number) <= upTo);

/** Arabic text compared without vowels, tatweel, alef forms or spaces (« القرآن » = « القران الكريم »'s start). */
const normalize = (text: string) => String(text || '').normalize('NFKC')
  .replace(/[\u064B-\u0652\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, '').toLowerCase();

/** Position of a subject in the chosen Arabic order (subjects not listed: after every listed one). */
export function arabicPosition(name: string, order: string[]) {
  const subject = normalize(name);
  const index = order.findIndex(entry => entry.split(/[/|،,]/).map(normalize).filter(Boolean).some(alternative => subject.includes(alternative)));
  return index === -1 ? order.length : index;
}

/** Sorts Arabic subjects (or report card lines): the chosen order first, then their own order, then by name. */
export function sortArabic<T extends { sortOrder?: number | null }>(rows: T[], nameOf: (row: T) => string, order: string[]) {
  return [...rows].sort((a, b) => arabicPosition(nameOf(a), order) - arabicPosition(nameOf(b), order)
    || (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || nameOf(a).localeCompare(nameOf(b), 'ar'));
}

/** Usual French names of the Arabic subjects (first match wins: the more precise names come first). */
const FRENCH_NAMES: [string, string][] = [
  ['الانتاج الكتابي', 'Production écrite'], ['التعبير', 'Expression'], ['الإملاء', 'Dictée'], ['المحفوظات', 'Récitation'],
  ['التجويد', 'Tajwid'], ['القرآن', 'Coran'], ['العقيدة', 'Croyance (Aqida)'], ['التوحيد', 'Unicité de Dieu (Tawhid)'],
  ['الحديث', 'Hadith'], ['العبادات', 'Adorations (Ibadat)'], ['الفقه', 'Jurisprudence (Fiqh)'], ['السيرة', 'Vie du Prophète (Sira)'],
  ['الأخلاق', 'Morale'], ['التهذيب', 'Éducation morale'], ['الآداب', 'Bonnes manières'], ['الأذكار', 'Invocations'], ['الأدعية', 'Invocations'],
  ['القراءة', 'Lecture'], ['الخط', 'Écriture'], ['الكتابة', 'Écriture'], ['القواعد', 'Grammaire'], ['النحو', 'Grammaire'], ['الصرف', 'Conjugaison'],
  ['المفردات', 'Vocabulaire'], ['الكفاية', 'Compétence'], ['اللغة العربية', 'Langue arabe'], ['الحساب', 'Calcul'], ['الرياضيات', 'Mathématiques'],
];

/** French name of a subject: the one chosen for it, else its usual translation (null if unknown or already in Latin letters). */
export function frenchSubjectName(name: string, nameFr?: string | null) {
  if (nameFr?.trim()) return nameFr.trim();
  if (!/[\u0600-\u06FF]/.test(name || '')) return null;
  const subject = normalize(name);
  return FRENCH_NAMES.find(([arabic]) => subject.includes(normalize(arabic)))?.[1] ?? null;
}
