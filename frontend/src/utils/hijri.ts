// Hijri (Umm al-Qura) date of a day, as printed on receipts. The browser computes it locally;
// the school's moon-sighting adjustment comes from the last "today" answer of the server.
const MONTHS = ['Mouharram', 'Safar', 'Rabi‘ al-awwal', 'Rabi‘ ath-thani', 'Joumada al-oula', 'Joumada ath-thania', 'Rajab', 'Cha‘bane', 'Ramadan', 'Chawwal', 'Dhou al-qi‘da', 'Dhou al-hijja'];
let adjustment = 0;
export const setHijriAdjustment = (days: number) => { adjustment = Number.isInteger(days) ? days : 0; };

export function hijriLabel(value?: string | Date): string {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) return '';
  try {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar' }).format(date);
    const shifted = new Date(new Date(`${day}T12:00:00Z`).getTime() + adjustment * 86_400_000);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }).formatToParts(shifted).map(part => [part.type, part.value]));
    const month = MONTHS[Number(parts.month) - 1];
    return month ? `${Number(parts.day)} ${month} ${Number(parts.year)} H` : '';
  } catch { return ''; }
}
