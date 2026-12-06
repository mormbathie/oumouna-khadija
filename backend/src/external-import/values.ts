/** Reading the values typed in other people's spreadsheets (dates, sex, amounts, months, yes/no). */

export const plain = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const text = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** 2018-03-05, 05/03/2018, 5-3-18, 5.3.2018, "5 mars 2018", Excel serial numbers. Returns YYYY-MM-DD or null. */
export function dateValue(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const build = (year: number, month: number, day: number) => {
    if (year < 100) year += year > 50 ? 1900 : 2000;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && year > 1900 && year < 2100 ? date.toISOString().slice(0, 10) : null;
  };
  let match = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
  if (match) return build(+match[1], +match[2], +match[3]);
  match = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (match) return build(+match[3], +match[2], +match[1]);
  if (/^\d{4,5}(\.\d+)?$/.test(raw)) {
    // Excel day number (days since 1899-12-30).
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(raw)) * 86400000);
    return build(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  match = plain(raw).match(/^(\d{1,2})(?:er)? ([a-z]+) (\d{4})$/);
  if (match) { const month = monthNumber(match[2]); if (month) return build(+match[3], month, +match[1]); }
  return null;
}

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'avr', 'mai', 'juin', 'juil', 'aou', 'sep', 'oct', 'nov', 'dec'];
function monthNumber(word: string) {
  const value = plain(word).replace(/\.$/, '');
  const full = MONTHS.indexOf(value);
  if (full >= 0) return full + 1;
  const short = MONTHS_SHORT.findIndex(prefix => value.startsWith(prefix));
  return short >= 0 ? short + 1 : 0;
}

/**
 * A billed month: 2026-10, 10/2026, "octobre 2026", "oct 26", or only "octobre" (the year is taken from the
 * school year: September–December of its first year, January–August of the second).
 */
export function monthValue(value: unknown, schoolYear?: { startDate: Date; endDate: Date } | null): string | null {
  const raw = text(value);
  if (!raw) return null;
  let match = raw.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (match && +match[2] >= 1 && +match[2] <= 12) return `${match[1]}-${match[2].padStart(2, '0')}`;
  match = raw.match(/^(\d{1,2})[-/.](\d{4}|\d{2})$/);
  if (match && +match[1] >= 1 && +match[1] <= 12) return `${match[2].length === 2 ? '20' + match[2] : match[2]}-${match[1].padStart(2, '0')}`;
  const date = dateValue(raw);
  if (date) return date.slice(0, 7);
  match = plain(raw).match(/^([a-z]+)(?: (\d{4}|\d{2}))?$/);
  if (!match) return null;
  const month = monthNumber(match[1]);
  if (!month) return null;
  let year = match[2] ? +(match[2].length === 2 ? '20' + match[2] : match[2]) : 0;
  if (!year && schoolYear) {
    const first = schoolYear.startDate.getUTCFullYear(), startMonth = schoolYear.startDate.getUTCMonth() + 1;
    year = month >= startMonth ? first : first + 1;
  }
  return year ? `${year}-${String(month).padStart(2, '0')}` : null;
}

export function genderValue(value: unknown): 'MALE' | 'FEMALE' | null {
  const v = plain(value);
  if (['m', 'h', 'g', 'garcon', 'masculin', 'homme', 'male', 'boy', 'fils', 'gars'].includes(v)) return 'MALE';
  if (['f', 'fille', 'feminin', 'femme', 'female', 'girl'].includes(v)) return 'FEMALE';
  return null;
}

/** "oui", "x", "1", "interne", "vrai" → true; "non", "", "0", "externe" → false; otherwise null. */
export function yesNo(value: unknown): boolean | null {
  const v = plain(value);
  if (!v || ['non', 'no', 'n', '0', 'faux', 'false', 'externe', 'demi pensionnaire'].includes(v)) return false;
  if (['oui', 'yes', 'o', 'y', 'x', '1', 'vrai', 'true', 'interne', 'internat', 'pensionnaire'].includes(v)) return true;
  return null;
}

/** "25 000", "25.000 F", "25000 FCFA", 25000 → 25000 (whole francs). */
export function amountValue(value: unknown): number | null {
  const raw = text(value).replace(/(f\s*cfa|fcfa|cfa|xof|francs?|f)\.?$/i, '').replace(/[\s  ]/g, '');
  if (!raw) return null;
  let normalized = raw;
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) normalized = raw.replace(/[.,]/g, '');
  else normalized = raw.replace(',', '.');
  const number = Number(normalized);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : null;
}

/** A Senegalese or international phone number kept as typed, if it holds 7 to 15 digits. */
export function phoneValue(value: unknown): string | null {
  const raw = text(value);
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 ? raw : null;
}

export function emailValue(value: unknown): string | null {
  const raw = text(value).toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw) ? raw : null;
}

export function paymentMethodValue(value: unknown): 'CASH' | 'WAVE' | 'ORANGE_MONEY' | 'BANK_TRANSFER' | 'CHECK' | null {
  const v = plain(value);
  if (!v || ['especes', 'espece', 'cash', 'liquide', 'caisse'].includes(v)) return 'CASH';
  if (v.includes('wave')) return 'WAVE';
  if (v.includes('orange') || v === 'om') return 'ORANGE_MONEY';
  if (v.includes('virement') || v.includes('banque') || v.includes('bank')) return 'BANK_TRANSFER';
  if (v.includes('cheque') || v.includes('check')) return 'CHECK';
  return null;
}

/** Trimestre 1/2/3, T1, 1er trimestre, "1". */
export function termValue(value: unknown): 'TRIMESTRE_1' | 'TRIMESTRE_2' | 'TRIMESTRE_3' | null {
  const match = plain(value).match(/([123])/);
  return match ? (`TRIMESTRE_${match[1]}` as any) : null;
}
