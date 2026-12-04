import { CalculationMethod, Coordinates, Madhab, PrayerTimes } from 'adhan';

// Everything here is computed locally: no network call is needed for the Hijri date,
// the prayer times or the Islamic holidays, so the school calendar keeps working offline.

export const SCHOOL_TIME_ZONE = 'Africa/Dakar';
// Parcelles Assainies, Dakar. Overridable with ISLAMIC_LATITUDE / ISLAMIC_LONGITUDE.
export const DEFAULT_LOCATION = { latitude: 14.7645, longitude: -17.4183, city: 'Dakar' };

export const HIJRI_MONTHS: ReadonlyArray<readonly [string, string]> = [
  ['Mouharram', 'محرم'],
  ['Safar', 'صفر'],
  ['Rabi‘ al-awwal', 'ربيع الأول'],
  ['Rabi‘ ath-thani', 'ربيع الآخر'],
  ['Joumada al-oula', 'جمادى الأولى'],
  ['Joumada ath-thania', 'جمادى الآخرة'],
  ['Rajab', 'رجب'],
  ['Cha‘bane', 'شعبان'],
  ['Ramadan', 'رمضان'],
  ['Chawwal', 'شوال'],
  ['Dhou al-qi‘da', 'ذو القعدة'],
  ['Dhou al-hijja', 'ذو الحجة'],
];

export const PRAYERS = [
  { key: 'fajr', name: 'Fajr', nameAr: 'الفجر' },
  { key: 'sunrise', name: 'Lever du soleil', nameAr: 'الشروق' },
  { key: 'dhuhr', name: 'Dhuhr', nameAr: 'الظهر' },
  { key: 'asr', name: 'Asr', nameAr: 'العصر' },
  { key: 'maghrib', name: 'Maghrib', nameAr: 'المغرب' },
  { key: 'isha', name: 'Isha', nameAr: 'العشاء' },
] as const;
export type PrayerKey = typeof PRAYERS[number]['key'];

export type HijriDate = { day: number; month: number; year: number; monthName: string; monthNameAr: string; label: string; labelAr: string };

const DAY_MS = 86_400_000;
const hijriFormatter = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: SCHOOL_TIME_ZONE });
const dakarDayFormatter = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: SCHOOL_TIME_ZONE });
const arabicDigits = (value: number) => String(value).replace(/\d/g, digit => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]);

/** The school-day (Dakar) of an instant, as YYYY-MM-DD. */
export function dakarDay(date: Date): string {
  return dakarDayFormatter.format(date);
}

/** Noon UTC of a YYYY-MM-DD day: a safe instant to convert, whatever the time zone. */
export function dayToDate(day: string): Date {
  return new Date(`${day}T12:00:00.000Z`);
}

/**
 * Hijri date (Umm al-Qura) of a school day. `adjustment` shifts it by whole days, because
 * Senegal follows the local moon sighting and is often one day behind the computed calendar.
 */
export function hijriDate(date: Date, adjustment = 0): HijriDate {
  const shifted = new Date(dayToDate(dakarDay(date)).getTime() + adjustment * DAY_MS);
  const parts = Object.fromEntries(hijriFormatter.formatToParts(shifted).map(part => [part.type, part.value]));
  const day = Number(parts.day), month = Number(parts.month), year = Number(parts.year);
  const [monthName, monthNameAr] = HIJRI_MONTHS[month - 1];
  return {
    day, month, year, monthName, monthNameAr,
    label: `${day} ${monthName} ${year} H`,
    labelAr: `${arabicDigits(day)} ${monthNameAr} ${arabicDigits(year)} هـ`,
  };
}

export type Location = { latitude: number; longitude: number; city: string };

/** The six times of a school day, as instants. Maliki/Shafi'i Asr, Muslim World League angles. */
export function prayerTimes(day: string, location: Location = DEFAULT_LOCATION): Record<PrayerKey, Date> {
  const [year, month, date] = day.split('-').map(Number);
  const params = CalculationMethod.MuslimWorldLeague();
  params.madhab = Madhab.Shafi;
  // adhan reads the calendar day from the local getters of the date it is given.
  const times = new PrayerTimes(new Coordinates(location.latitude, location.longitude), new Date(year, month - 1, date), params);
  return { fajr: times.fajr, sunrise: times.sunrise, dhuhr: times.dhuhr, asr: times.asr, maghrib: times.maghrib, isha: times.isha };
}

/** The next of the five prayers (sunrise excluded) after `now`, or null after Isha. */
export function nextPrayer(times: Record<PrayerKey, Date>, now: Date): PrayerKey | null {
  const order: PrayerKey[] = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  return order.find(key => times[key].getTime() > now.getTime()) ?? null;
}

export const ISLAMIC_EVENTS = [
  { key: 'NEW_YEAR', month: 1, day: 1, name: 'Nouvel an hégirien', nameAr: 'رأس السنة الهجرية', holiday: false },
  { key: 'ACHURA', month: 1, day: 10, name: 'Tamkharit (Achoura)', nameAr: 'عاشوراء', holiday: true },
  { key: 'MAGAL', month: 2, day: 18, name: 'Grand Magal de Touba', nameAr: 'مغال طوبى', holiday: true },
  { key: 'MAWLID', month: 3, day: 12, name: 'Gamou (Maouloud)', nameAr: 'المولد النبوي', holiday: true },
  { key: 'ISRA', month: 7, day: 27, name: 'Isra et Mi‘raj', nameAr: 'الإسراء والمعراج', holiday: false },
  { key: 'RAMADAN', month: 9, day: 1, name: 'Début du Ramadan', nameAr: 'بداية رمضان', holiday: false },
  { key: 'QADR', month: 9, day: 27, name: 'Laylat al-Qadr (Nuit du destin)', nameAr: 'ليلة القدر', holiday: false },
  { key: 'FITR', month: 10, day: 1, name: 'Korité (Aïd el-Fitr)', nameAr: 'عيد الفطر', holiday: true },
  { key: 'ARAFAT', month: 12, day: 9, name: 'Jour d’Arafat', nameAr: 'يوم عرفة', holiday: false },
  { key: 'ADHA', month: 12, day: 10, name: 'Tabaski (Aïd el-Adha)', nameAr: 'عيد الأضحى', holiday: true },
] as const;

export type IslamicEvent = { key: string; name: string; nameAr: string; holiday: boolean; date: string; hijri: HijriDate };

/** The Islamic events falling between two days (inclusive), in date order. */
export function islamicEventsBetween(start: string, end: string, adjustment = 0): IslamicEvent[] {
  const events: IslamicEvent[] = [];
  for (let time = dayToDate(start).getTime(); time <= dayToDate(end).getTime(); time += DAY_MS) {
    const date = new Date(time);
    const hijri = hijriDate(date, adjustment);
    for (const event of ISLAMIC_EVENTS) {
      if (event.month === hijri.month && event.day === hijri.day) events.push({ key: event.key, name: event.name, nameAr: event.nameAr, holiday: event.holiday, date: dakarDay(date), hijri });
    }
  }
  return events;
}

/** Ramadan status of a day: the day of fasting during the month, or the days left before it. */
export function ramadanStatus(date: Date, adjustment = 0): { active: boolean; day: number | null; daysUntil: number | null } {
  const hijri = hijriDate(date, adjustment);
  if (hijri.month === 9) return { active: true, day: hijri.day, daysUntil: null };
  for (let offset = 1; offset <= 40; offset += 1) {
    const ahead = hijriDate(new Date(date.getTime() + offset * DAY_MS), adjustment);
    if (ahead.month === 9 && ahead.day === 1) return { active: false, day: null, daysUntil: offset };
  }
  return { active: false, day: null, daysUntil: null };
}

/** A stable index for "of the day" content: the same all day long, different the next day. */
export function dailyIndex(day: string, size: number, salt = 0): number {
  const days = Math.floor(dayToDate(day).getTime() / DAY_MS);
  return ((days * 7919 + salt) % size + size) % size;
}
