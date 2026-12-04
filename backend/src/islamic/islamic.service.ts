import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import {
  DEFAULT_LOCATION, Location, PRAYERS, dailyIndex, dakarDay, dayToDate, hijriDate, islamicEventsBetween, nextPrayer, prayerTimes, ramadanStatus,
} from './islamic-calendar';

const ADJUSTMENT_KEY = 'islamic.hijriAdjustment';
const TOTAL_AYAHS = 6236;
const NAWAWI_SIZE = 42;
const QURAN_API = 'https://api.alquran.cloud/v1';
const HADITH_API = 'https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions';
const AUDIO_CDN = 'https://cdn.islamic.network/quran/audio/128/ar.alafasy';
const RETRY_AFTER_FAILURE_MS = 10 * 60_000;

export type Verse = { number: number; surah: number; surahName: string; surahNameAr: string; ayah: number; arabic: string; french: string; audio: string; source: string };
export type Hadith = { number: number; arabic: string; french: string; collection: string; source: string };

/** Today's Islamic information for the school: Hijri date, prayers, Ramadan, verse and hadith of the day. */
@Injectable()
export class IslamicService {
  private readonly logger = new Logger(IslamicService.name);
  private verseCache: { day: string; verse: Verse | null; failedAt?: number } | null = null;
  private hadithCache: { fr: string[]; ar: string[]; failedAt?: number } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private location(): Location {
    const latitude = Number(process.env.ISLAMIC_LATITUDE), longitude = Number(process.env.ISLAMIC_LONGITUDE);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) return { latitude, longitude, city: process.env.ISLAMIC_CITY || DEFAULT_LOCATION.city };
    return DEFAULT_LOCATION;
  }

  async adjustment(): Promise<number> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: ADJUSTMENT_KEY } });
    const value = Number(row?.value ?? 0);
    return Number.isInteger(value) && Math.abs(value) <= 2 ? value : 0;
  }

  async setAdjustment(value: unknown, actor: ActingUser) {
    const adjustment = Number(value);
    if (!Number.isInteger(adjustment) || Math.abs(adjustment) > 2) throw new BadRequestException('Le décalage doit être compris entre -2 et +2 jours.');
    const author = actorStamp(actor);
    await this.prisma.appSetting.upsert({
      where: { key: ADJUSTMENT_KEY },
      create: { key: ADJUSTMENT_KEY, value: String(adjustment), updatedByName: author.name },
      update: { value: String(adjustment), updatedByName: author.name },
    });
    return { adjustment, hijri: hijriDate(new Date(), adjustment) };
  }

  async today(now = new Date()) {
    const adjustment = await this.adjustment();
    const day = dakarDay(now);
    const location = this.location();
    const times = prayerTimes(day, location);
    const tomorrow = dakarDay(new Date(dayToDate(day).getTime() + 86_400_000));
    const [verse, hadith] = await Promise.all([this.verseOfTheDay(day), this.hadithOfTheDay(day)]);
    const ramadan = ramadanStatus(now, adjustment);
    return {
      date: day,
      location,
      hijri: hijriDate(now, adjustment),
      adjustment,
      isFriday: dayToDate(day).getUTCDay() === 5,
      prayers: PRAYERS.map(prayer => ({ ...prayer, time: times[prayer.key].toISOString() })),
      next: nextPrayer(times, now),
      tomorrowFajr: prayerTimes(tomorrow, location).fajr.toISOString(),
      ramadan: { ...ramadan, iftar: times.maghrib.toISOString(), suhoorEnds: times.fajr.toISOString() },
      verse,
      hadith,
    };
  }

  /** The prayer times of every day of a month (YYYY-MM). */
  month(month?: string) {
    const value = month || dakarDay(new Date()).slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw new BadRequestException('Mois invalide (AAAA-MM).');
    const [year, monthNumber] = value.split('-').map(Number);
    const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const location = this.location();
    return this.adjustment().then(adjustment => ({
      month: value,
      location,
      days: Array.from({ length: days }, (_, index) => {
        const day = `${value}-${String(index + 1).padStart(2, '0')}`;
        const times = prayerTimes(day, location);
        return { date: day, hijri: hijriDate(dayToDate(day), adjustment), times: Object.fromEntries(PRAYERS.map(prayer => [prayer.key, times[prayer.key].toISOString()])) };
      }),
    }));
  }

  /** The Islamic events of a school year, each with the school holiday already saved for it, if any. */
  async events(academicYearId?: string) {
    const year = academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: academicYearId } })
      : await this.prisma.academicYear.findFirst({ where: { isCurrent: true }, orderBy: { startDate: 'desc' } });
    const start = year ? dakarDay(year.startDate) : dakarDay(new Date());
    const end = year ? dakarDay(year.endDate) : dakarDay(new Date(Date.now() + 365 * 86_400_000));
    const adjustment = await this.adjustment();
    const events = islamicEventsBetween(start, end, adjustment);
    // A saved holiday can sit a day or two away from the computed date (moon sighting): match by name nearby.
    const holidays = await this.prisma.schoolHoliday.findMany({
      where: { date: { gte: new Date(dayToDate(start).getTime() - 5 * 86_400_000), lte: new Date(dayToDate(end).getTime() + 5 * 86_400_000) } },
      orderBy: { date: 'asc' },
    });
    return {
      academicYear: year ? { id: year.id, name: year.name, startDate: start, endDate: end } : null,
      adjustment,
      events: events.map(event => {
        const target = dayToDate(event.date).getTime();
        const saved = holidays.filter(holiday => holiday.name.startsWith(event.name.split(' (')[0]) && Math.abs(holiday.date.getTime() - target) <= 4 * 86_400_000);
        return { ...event, savedHolidays: saved.map(holiday => ({ id: holiday.id, date: holiday.date.toISOString().slice(0, 10), name: holiday.name })) };
      }),
    };
  }

  private async fetchJson(url: string): Promise<any> {
    const response = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
    return response.json();
  }

  /** A short verse, the same for the whole day, from AlQuran Cloud (Uthmani text + Hamidullah translation). */
  async verseOfTheDay(day: string): Promise<Verse | null> {
    const cached = this.verseCache;
    if (cached?.day === day && (cached.verse || (cached.failedAt && Date.now() - cached.failedAt < RETRY_AFTER_FAILURE_MS))) return cached.verse;
    try {
      let number = dailyIndex(day, TOTAL_AYAHS) + 1;
      for (let attempt = 0; attempt < 6; attempt += 1, number = number % TOTAL_AYAHS + 1) {
        const body = await this.fetchJson(`${QURAN_API}/ayah/${number}/editions/quran-uthmani,fr.hamidullah`);
        const [arabic, french] = body?.data || [];
        if (!arabic?.text || !french?.text) throw new Error('Réponse AlQuran Cloud incomplète.');
        if (arabic.text.length > 320 && attempt < 5) continue; // keep the card readable: prefer a short verse
        const verse: Verse = {
          number, surah: arabic.surah.number, surahName: arabic.surah.englishName, surahNameAr: String(arabic.surah.name).replace(/^سُورَةُ\s*/, ''),
          ayah: arabic.numberInSurah, arabic: arabic.text, french: french.text, audio: `${AUDIO_CDN}/${number}.mp3`, source: 'AlQuran Cloud · trad. Hamidullah',
        };
        this.verseCache = { day, verse };
        return verse;
      }
    } catch (error) {
      this.logger.warn(`Verset du jour indisponible : ${(error as Error).message}`);
    }
    this.verseCache = { day, verse: null, failedAt: Date.now() };
    return null;
  }

  /** One of an-Nawawi's forty hadiths, in Arabic and French, from the open hadith-api collection. */
  async hadithOfTheDay(day: string): Promise<Hadith | null> {
    if (!this.hadithCache?.fr.length && !(this.hadithCache?.failedAt && Date.now() - this.hadithCache.failedAt < RETRY_AFTER_FAILURE_MS)) {
      try {
        const [fr, ar] = await Promise.all([this.fetchJson(`${HADITH_API}/fra-nawawi.min.json`), this.fetchJson(`${HADITH_API}/ara-nawawi.min.json`)]);
        const texts = (edition: any) => (edition?.hadiths || []).map((hadith: any) => cleanHadith(String(hadith.text || '')));
        this.hadithCache = { fr: texts(fr), ar: texts(ar) };
      } catch (error) {
        this.logger.warn(`Hadith du jour indisponible : ${(error as Error).message}`);
        this.hadithCache = { fr: [], ar: [], failedAt: Date.now() };
      }
    }
    const cache = this.hadithCache;
    if (!cache?.fr.length) return null;
    const index = dailyIndex(day, Math.min(NAWAWI_SIZE, cache.fr.length), 17);
    return { number: index + 1, french: cache.fr[index], arabic: cache.ar[index] || '', collection: 'Les 40 hadiths de l’imam an-Nawawi', source: 'hadith-api (fawazahmed0)' };
  }
}

function cleanHadith(text: string) {
  return text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{2,}/g, '\n').trim();
}
