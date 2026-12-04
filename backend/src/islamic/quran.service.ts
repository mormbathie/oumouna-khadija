import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

const QURAN_API = 'https://api.alquran.cloud/v1';
const RETRY_AFTER_FAILURE_MS = 2 * 60_000;
export const LAST_PAGE = 604;

export type QuranAyah = {
  number: number; surah: number; ayah: number; page: number; juz: number; hizbQuarter: number; sajda: boolean;
  arabic: string; french: string;
};
export type QuranSurah = { number: number; name: string; transliteration: string; translation: string; revelation: string; verses: number; startPage: number };
export type QuranJuz = { number: number; startPage: number; surah: number; ayah: number };
type QuranText = { surahs: QuranSurah[]; juz: QuranJuz[]; ayahs: QuranAyah[]; byPage: Map<number, QuranAyah[]> };

/** The first verse of every surah except Al-Fatiha and At-Tawba starts with the basmala in this edition: it is shown as a header instead. */
export function stripBasmala(surah: number, ayah: number, text: string, basmala: string) {
  if (ayah !== 1 || surah === 1 || surah === 9 || !basmala || !text.startsWith(basmala)) return text;
  return text.slice(basmala.length).trim();
}

/** Builds the reader's data from the two AlQuran Cloud editions (Uthmani Arabic text of the Medina Mushaf, Hamidullah French translation). */
export function buildQuran(arabic: any, french: any): QuranText {
  const arSurahs: any[] = arabic?.data?.surahs || [], frSurahs: any[] = french?.data?.surahs || [];
  if (arSurahs.length !== 114 || frSurahs.length !== 114) throw new Error('Édition du Coran incomplète');
  // Al-Fatiha's first verse is the basmala itself, spelled exactly as in the other surahs of this edition.
  const basmala = String(arSurahs[0].ayahs[0].text).trim();
  const surahs: QuranSurah[] = [], ayahs: QuranAyah[] = [], byPage = new Map<number, QuranAyah[]>();
  arSurahs.forEach((surah, index) => {
    const translated = frSurahs[index];
    if (surah.ayahs.length !== translated.ayahs.length) throw new Error(`Sourate ${surah.number} : traduction incomplète`);
    surahs.push({ number: surah.number, name: surah.name, transliteration: surah.englishName, translation: surah.englishNameTranslation, revelation: surah.revelationType === 'Medinan' ? 'Médinoise' : 'Mecquoise', verses: surah.ayahs.length, startPage: surah.ayahs[0].page });
    surah.ayahs.forEach((ayah: any, i: number) => {
      const row: QuranAyah = {
        number: ayah.number, surah: surah.number, ayah: ayah.numberInSurah, page: ayah.page, juz: ayah.juz, hizbQuarter: ayah.hizbQuarter, sajda: !!ayah.sajda,
        arabic: stripBasmala(surah.number, ayah.numberInSurah, ayah.text, basmala), french: translated.ayahs[i].text,
      };
      ayahs.push(row);
      byPage.set(row.page, [...(byPage.get(row.page) || []), row]);
    });
  });
  if (ayahs.length !== 6236 || byPage.size !== LAST_PAGE) throw new Error('Pagination du Mushaf incomplète');
  const juz: QuranJuz[] = [];
  for (const ayah of ayahs) if (!juz.length || juz[juz.length - 1].number !== ayah.juz) juz.push({ number: ayah.juz, startPage: ayah.page, surah: ayah.surah, ayah: ayah.ayah });
  if (juz.length !== 30) throw new Error('Découpage en juz incomplet');
  return { surahs, juz, ayahs, byPage };
}

/**
 * The whole Quran for the in-app reader. Both editions are fetched once (about 4 MB) and kept in memory,
 * so pupils, parents and staff never wait on the outside service again; a failed download is retried after two minutes.
 */
@Injectable()
export class QuranService {
  private readonly logger = new Logger(QuranService.name);
  private loading: Promise<QuranText> | null = null;
  private failedAt = 0;

  private async fetchJson(url: string) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
    return response.json();
  }

  private text(): Promise<QuranText> {
    if (!this.loading) {
      if (this.failedAt && Date.now() - this.failedAt < RETRY_AFTER_FAILURE_MS) throw new ServiceUnavailableException('Le texte du Coran est momentanément indisponible. Réessayez dans quelques minutes.');
      this.loading = Promise.all([this.fetchJson(`${QURAN_API}/quran/quran-uthmani`), this.fetchJson(`${QURAN_API}/quran/fr.hamidullah`)])
        .then(([arabic, french]) => buildQuran(arabic, french))
        .catch(error => {
          this.logger.warn(`Coran indisponible : ${error?.message || error}`);
          this.loading = null; this.failedAt = Date.now();
          throw new ServiceUnavailableException('Le texte du Coran est momentanément indisponible. Réessayez dans quelques minutes.');
        });
    }
    return this.loading;
  }

  async surahs() { return (await this.text()).surahs; }

  /** Table of contents: the 114 surahs and the 30 juz with their first page. */
  async index() { const quran = await this.text(); return { surahs: quran.surahs, juz: quran.juz }; }

  async page(value: unknown) {
    const page = Number(value);
    if (!Number.isInteger(page) || page < 1 || page > LAST_PAGE) throw new BadRequestException(`La page doit être comprise entre 1 et ${LAST_PAGE}.`);
    const quran = await this.text();
    const ayahs = quran.byPage.get(page)!;
    const surahs = [...new Set(ayahs.map(ayah => ayah.surah))].map(number => quran.surahs[number - 1]);
    return { page, lastPage: LAST_PAGE, juz: ayahs[0].juz, hizbQuarter: ayahs[0].hizbQuarter, surahs, ayahs };
  }
}
