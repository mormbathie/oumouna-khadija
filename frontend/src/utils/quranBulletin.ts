import { escapeHtml } from './schoolDocuments';
import { SURAHS } from '../config/quranSurahs';

/** The "Mémorisation du Coran" block of the printed report card; empty when nothing is recorded. */
export function quranBulletinSection(sheet: any): string {
  if (!sheet?.entries?.length) return '';
  const { summary, entries } = sheet;
  const latest = [...entries].filter((entry: any) => entry.status === 'MEMORIZED' && entry.recitedAt)
    .sort((a: any, b: any) => String(b.recitedAt).localeCompare(String(a.recitedAt))).slice(0, 5)
    .map((entry: any) => SURAHS[entry.surah - 1]?.[2]).filter(Boolean);
  const review = entries.filter((entry: any) => entry.status === 'REVIEW').map((entry: any) => SURAHS[entry.surah - 1]?.[2]).filter(Boolean);
  return `<h3>Mémorisation du Coran</h3><p><b>${summary.memorized}</b> sourate(s) mémorisée(s), soit ${summary.ayahsMemorized} versets · Juz’ Amma : ${summary.juzAmma}/${summary.juzAmmaTotal} · En cours : ${summary.learning}</p>${latest.length ? `<p>Dernières sourates récitées : ${escapeHtml(latest.join(', '))}</p>` : ''}${review.length ? `<p>À revoir : ${escapeHtml(review.join(', '))}</p>` : ''}`;
}
