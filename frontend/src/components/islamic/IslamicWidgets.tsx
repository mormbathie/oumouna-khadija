import { useEffect, useRef, useState } from 'react';
import { BookOpenText, Moon, Pause, Play, Quote, Sunrise } from 'lucide-react';
import { islamicApi } from '../../services/api';
import { setHijriAdjustment } from '../../utils/hijri';

export type Prayer = { key: string; name: string; nameAr: string; time: string };
export type IslamicToday = {
  date: string;
  location: { city: string };
  hijri: { day: number; month: number; year: number; label: string; labelAr: string; monthName: string };
  adjustment: number;
  isFriday: boolean;
  prayers: Prayer[];
  tomorrowFajr: string;
  ramadan: { active: boolean; day: number | null; daysUntil: number | null; iftar: string; suhoorEnds: string };
  verse: { surah: number; surahName: string; surahNameAr: string; ayah: number; arabic: string; french: string; audio: string; source: string } | null;
  hadith: { number: number; arabic: string; french: string; collection: string; source: string } | null;
};

const TIME_ZONE = 'Africa/Dakar';
export const prayerTime = (iso: string) => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE }).format(new Date(iso));

let cache: { at: number; data: IslamicToday } | null = null;
let pending: Promise<IslamicToday> | null = null;

/** Today's Islamic information, shared by every widget and refreshed every 10 minutes. */
export function useIslamicToday(enabled = true) {
  const [data, setData] = useState<IslamicToday | null>(cache?.data ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = () => {
      if (cache && Date.now() - cache.at < 10 * 60_000) { setData(cache.data); return; }
      pending ??= islamicApi.today().then((result: IslamicToday) => { cache = { at: Date.now(), data: result }; setHijriAdjustment(result.adjustment); return result; }).finally(() => { pending = null; });
      pending.then(result => { if (active) { setData(result); setFailed(false); } }).catch(() => { if (active) setFailed(true); });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [enabled]);
  return { data, failed };
}

/** Clears the cached day, after the Hijri adjustment changed. */
export function resetIslamicToday() { cache = null; }

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), intervalMs); return () => window.clearInterval(timer); }, [intervalMs]);
  return now;
}

function duration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours ? `${hours} h ${String(rest).padStart(2, '0')}` : `${rest} min`;
}

const FIVE = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

/** The next of the five prayers, rolling over to tomorrow's Fajr after Isha. */
export function upcomingPrayer(data: IslamicToday, now: number) {
  const prayers = data.prayers.filter(prayer => FIVE.includes(prayer.key));
  const next = prayers.find(prayer => new Date(prayer.time).getTime() > now);
  if (next) return { key: next.key, name: next.name, time: next.time, tomorrow: false };
  const fajr = prayers[0];
  return { key: 'fajr', name: fajr?.name || 'Fajr', time: data.tomorrowFajr, tomorrow: true };
}

// A light eight-pointed-star lattice, drawn in the band's own ink.
const pattern = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56"><g fill="none" stroke="#e9d9a8" stroke-width="1"><path d="M28 6l6 16 16 6-16 6-6 16-6-16-16-6 16-6z"/><path d="M12 12h32v32H12z" transform="rotate(45 28 28)"/></g></svg>')}")`;

/** Dark band: Hijri date, Friday / Ramadan notice, the five prayers and the countdown to the next one. */
export function PrayerBand({ data, compact = false }: { data: IslamicToday; compact?: boolean }) {
  const now = useNow();
  const next = upcomingPrayer(data, now);
  const gregorian = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: TIME_ZONE }).format(new Date(`${data.date}T12:00:00Z`));
  const iftarIn = new Date(data.ramadan.iftar).getTime() - now;
  return <section aria-label="Heures de prière et date hégirienne" className="relative overflow-hidden rounded-2xl bg-[#30331f] text-white shadow-[0_8px_24px_-12px_rgba(48,51,31,0.5)]">
    <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.07]" style={{ backgroundImage: pattern }} />
    <div className={`relative grid gap-5 ${compact ? 'p-4' : 'p-5'} lg:grid-cols-[minmax(240px,1fr)_2fr] lg:items-center`}>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#e9d9a8]"><Moon className="h-3.5 w-3.5" />Calendrier hégirien</p>
        <p className="mt-1 text-2xl font-bold tracking-tight">{data.hijri.label}</p>
        <p className="mt-0.5 text-lg text-[#e9d9a8]" dir="rtl" lang="ar">{data.hijri.labelAr}</p>
        <p className="mt-1 text-xs capitalize text-white/60">{gregorian} · {data.location.city}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {data.isFriday && <span className="rounded-full bg-[#b8861a] px-2.5 py-0.5 text-[11px] font-semibold">Joumou‘a Moubarak — prière du vendredi</span>}
          {data.ramadan.active && <span className="rounded-full bg-[#b8861a] px-2.5 py-0.5 text-[11px] font-semibold">Ramadan · jour {data.ramadan.day}</span>}
          {!data.ramadan.active && data.ramadan.daysUntil !== null && <span className="rounded-full border border-[#e9d9a8]/40 px-2.5 py-0.5 text-[11px] font-semibold text-[#e9d9a8]">Ramadan dans {data.ramadan.daysUntil} jour{data.ramadan.daysUntil > 1 ? 's' : ''}</span>}
        </div>
      </div>
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#e9d9a8]">Heures de prière</p>
          <p className="text-sm" aria-live="polite">Prochaine : <b className="text-[#f3c766]">{next.name}</b>{next.tomorrow ? ' (demain)' : ''} à <b>{prayerTime(next.time)}</b> · dans {duration(new Date(next.time).getTime() - now)}</p>
        </div>
        <ol className="grid grid-cols-5 gap-1.5 sm:gap-2">
          {data.prayers.filter(prayer => FIVE.includes(prayer.key)).map(prayer => {
            const isNext = !next.tomorrow && prayer.key === next.key;
            const past = new Date(prayer.time).getTime() <= now;
            return <li key={prayer.key} aria-current={isNext ? 'time' : undefined} className={`rounded-xl px-1.5 py-2 text-center sm:px-3 ${isNext ? 'bg-[#f3c766] text-[#30331f] shadow-md' : past ? 'bg-white/5 text-white/50' : 'bg-white/10'}`}>
              <p className="truncate text-[11px] font-semibold sm:text-xs">{prayer.name}</p>
              <p className={`truncate text-[11px] ${isNext ? 'text-[#30331f]/70' : 'text-[#e9d9a8]/80'}`} dir="rtl" lang="ar">{prayer.nameAr}</p>
              <p className="mt-0.5 text-base font-bold sm:text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>{prayerTime(prayer.time)}</p>
            </li>;
          })}
        </ol>
        {data.ramadan.active && <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/80">
          <span className="inline-flex items-center gap-1"><Sunrise className="h-3.5 w-3.5" />Fin du suhour : <b>{prayerTime(data.ramadan.suhoorEnds)}</b></span>
          <span>Iftar : <b className="text-[#f3c766]">{prayerTime(data.ramadan.iftar)}</b>{iftarIn > 0 ? ` (dans ${duration(iftarIn)})` : ''}</span>
        </p>}
      </div>
    </div>
  </section>;
}

const card = 'rounded-2xl border border-[#e8e0cb] bg-white p-5 shadow-[0_1px_2px_rgba(48,51,31,0.04),0_8px_24px_-12px_rgba(48,51,31,0.12)]';

export function VerseCard({ verse }: { verse: NonNullable<IslamicToday['verse']> }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => () => { audio.current?.pause(); }, []);
  const toggle = () => {
    if (!audio.current) {
      audio.current = new Audio(verse.audio);
      audio.current.addEventListener('ended', () => setPlaying(false));
      audio.current.addEventListener('pause', () => setPlaying(false));
      audio.current.addEventListener('play', () => setPlaying(true));
    }
    if (audio.current.paused) void audio.current.play().catch(() => setPlaying(false)); else audio.current.pause();
  };
  return <article className={`${card} flex flex-col`}>
    <div className="mb-3 flex items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 font-semibold text-stone-900"><BookOpenText className="h-4 w-4 text-[#8a6a14]" />Verset du jour</h2>
        <p className="text-xs text-stone-500">Sourate {verse.surahName} (<span dir="rtl" lang="ar">{verse.surahNameAr}</span>), verset {verse.ayah}</p></div>
      <button type="button" onClick={toggle} aria-label={playing ? 'Mettre la récitation en pause' : 'Écouter la récitation'} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#d9cba3] px-3 py-1.5 text-xs font-semibold text-[#30331f] hover:bg-[#fbf7ec]">{playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}{playing ? 'Pause' : 'Écouter'}</button>
    </div>
    <p className="rounded-xl bg-[#fbf7ec] p-4 text-right text-2xl leading-[2.2] text-[#30331f]" dir="rtl" lang="ar" style={{ fontFamily: '"Amiri","Scheherazade New","Noto Naskh Arabic",serif' }}>{verse.arabic}</p>
    <p className="mt-3 text-sm italic leading-relaxed text-stone-700">« {verse.french} »</p>
    <p className="mt-auto pt-3 text-[11px] text-stone-400">Récitation : Mishary Alafasy · {verse.source}</p>
  </article>;
}

export function HadithCard({ hadith }: { hadith: NonNullable<IslamicToday['hadith']> }) {
  const [expanded, setExpanded] = useState(false);
  const long = hadith.french.length > 420;
  return <article className={`${card} flex flex-col`}>
    <div className="mb-3"><h2 className="flex items-center gap-2 font-semibold text-stone-900"><Quote className="h-4 w-4 text-[#8a6a14]" />Hadith du jour</h2>
      <p className="text-xs text-stone-500">{hadith.collection}, n° {hadith.number}</p></div>
    {hadith.arabic && <div className="rounded-xl bg-[#fbf7ec] p-4"><p className={`text-right text-lg leading-[2] text-[#30331f] ${expanded ? '' : 'line-clamp-3'}`} dir="rtl" lang="ar" style={{ fontFamily: '"Amiri","Scheherazade New","Noto Naskh Arabic",serif' }}>{hadith.arabic}</p></div>}
    <p className={`mt-3 whitespace-pre-line text-sm leading-relaxed text-stone-700 ${expanded ? '' : 'line-clamp-6'}`}>{hadith.french}</p>
    {long && <button type="button" onClick={() => setExpanded(value => !value)} className="mt-1 self-start text-xs font-semibold text-[#8a6a14] hover:underline">{expanded ? 'Réduire' : 'Lire la suite'}</button>}
    <p className="mt-auto pt-3 text-[11px] text-stone-400">Source : {hadith.source}</p>
  </article>;
}
