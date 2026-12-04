import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Pause, Play, Square } from 'lucide-react';
import '@fontsource/amiri-quran/arabic-400.css';
import { quranApi } from '../services/api';

const card = 'rounded-2xl border border-[#e8e0cb] bg-white p-4 shadow-[0_1px_2px_rgba(48,51,31,0.04),0_8px_24px_-12px_rgba(48,51,31,0.12)]';
const LAST_PAGE = 604;
const BASMALA = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';

/** Reciters offered by the Islamic Network audio CDN, verse by verse (each checked to answer at this bitrate). */
export const RECITERS: { id: string; name: string; bitrate: number }[] = [
  { id: 'ar.husary', name: 'Mahmoud Khalil Al-Husary (murattal)', bitrate: 128 },
  { id: 'ar.husarymujawwad', name: 'Mahmoud Khalil Al-Husary (mujawwad)', bitrate: 128 },
  { id: 'ar.minshawi', name: 'Mohamed Siddiq Al-Minshawi', bitrate: 128 },
  { id: 'ar.abdulbasitmurattal', name: 'Abdul Basit Abdul Samad (murattal)', bitrate: 192 },
  { id: 'ar.abdulsamad', name: 'Abdul Basit Abdul Samad (mujawwad)', bitrate: 64 },
  { id: 'ar.alafasy', name: 'Mishary Rashid Alafasy', bitrate: 128 },
  { id: 'ar.mahermuaiqly', name: 'Maher Al-Muaiqly', bitrate: 128 },
  { id: 'ar.shaatree', name: 'Abu Bakr Ash-Shaatree', bitrate: 128 },
  { id: 'ar.abdurrahmaansudais', name: 'Abdurrahman As-Sudais', bitrate: 64 },
  { id: 'ar.saoodshuraym', name: 'Saud Ash-Shuraym', bitrate: 64 },
  { id: 'ar.hudhaify', name: 'Ali Al-Hudhaify', bitrate: 64 },
  { id: 'ar.ahmedajamy', name: 'Ahmed Al-Ajamy', bitrate: 64 },
];
const audioUrl = (reciter: string, ayah: number) => {
  const r = RECITERS.find(item => item.id === reciter) || RECITERS[0];
  return `https://cdn.islamic.network/quran/audio/${r.bitrate}/${r.id}/${ayah}.mp3`;
};
// Scanned pages of the King Fahd Complex Medina Mushaf (Hafs), as published by King Saud University.
const mushafImage = (page: number) => `https://quran.ksu.edu.sa/png_big/${page}.png`;

type Mode = 'mushaf' | 'bilingual' | 'arabic';
const MODES: [Mode, string][] = [['mushaf', 'Mushaf de Médine'], ['bilingual', 'Arabe + français'], ['arabic', 'Arabe seul']];
const arabicDigits = (n: number) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

const stored = <T,>(key: string, fallback: T, valid: (value: any) => boolean): T => {
  try { const raw = localStorage.getItem(key); const value = raw === null ? null : JSON.parse(raw); return valid(value) ? value : fallback; } catch { return fallback; }
};
const store = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private browsing */ } };

export function QuranPage() {
  const [surahs, setSurahs] = useState<any[]>([]);
  const [page, setPage] = useState<number>(() => stored('oumouna.quran.page', 1, v => Number.isInteger(v) && v >= 1 && v <= LAST_PAGE));
  const [mode, setMode] = useState<Mode>(() => stored('oumouna.quran.mode', 'mushaf', v => MODES.some(([m]) => m === v)));
  const [reciter, setReciter] = useState<string>(() => stored('oumouna.quran.reciter', RECITERS[0].id, v => RECITERS.some(r => r.id === v)));
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [imageFailed, setImageFailed] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null); // global number of the verse being recited
  const [paused, setPaused] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const continueOnPage = useRef<number | null>(null); // after the last verse of a page, recitation continues on the next one
  const [pageInput, setPageInput] = useState(String(page));

  useEffect(() => { quranApi.surahs().then(setSurahs).catch(e => setError(e?.response?.data?.message || 'La liste des sourates n’a pas pu être chargée.')); }, []);
  useEffect(() => {
    let active = true;
    setData(null); setError(''); setImageFailed(false); setPageInput(String(page)); store('oumouna.quran.page', page);
    quranApi.page(page).then(result => { if (active) setData(result); }).catch(e => { if (active) setError(e?.response?.data?.message || 'La page n’a pas pu être chargée.'); });
    return () => { active = false; };
  }, [page]);
  useEffect(() => store('oumouna.quran.mode', mode), [mode]);
  useEffect(() => store('oumouna.quran.reciter', reciter), [reciter]);

  const ayahs: any[] = useMemo(() => data?.ayahs || [], [data]);

  const stop = useCallback(() => {
    audio.current?.pause();
    audio.current = null; continueOnPage.current = null;
    setPlaying(null); setPaused(false);
  }, []);
  useEffect(() => stop, [stop]);

  const play = useCallback((index: number, list: any[]) => {
    const ayah = list[index];
    audio.current?.pause();
    if (!ayah) return;
    const sound = new Audio(audioUrl(reciter, ayah.number));
    audio.current = sound;
    setPlaying(ayah.number); setPaused(false);
    sound.onended = () => {
      if (audio.current !== sound) return;
      if (index + 1 < list.length) play(index + 1, list);
      else if (ayah.page < LAST_PAGE) { continueOnPage.current = ayah.page + 1; setPage(ayah.page + 1); }
      else stop();
    };
    sound.onerror = () => { if (audio.current === sound) { stop(); setError('La récitation n’a pas pu être lue. Vérifiez la connexion internet.'); } };
    void sound.play().catch(() => { if (audio.current === sound) stop(); });
  }, [reciter, stop]);

  // The next page has loaded while reciting: carry on from its first verse.
  useEffect(() => {
    if (data && continueOnPage.current === data.page) { continueOnPage.current = null; play(0, data.ayahs); }
  }, [data, play]);

  // Changing reciter during a recitation restarts the current verse with the new voice.
  const restartFrom = useRef<number | null>(null);
  const changeReciter = (id: string) => {
    const index = ayahs.findIndex(ayah => ayah.number === playing);
    audio.current?.pause(); audio.current = null;
    restartFrom.current = index >= 0 ? index : null;
    setReciter(id);
  };
  useEffect(() => {
    if (restartFrom.current === null) return;
    const index = restartFrom.current; restartFrom.current = null;
    play(index, ayahs);
  }, [play, ayahs]);

  const togglePlay = () => {
    if (playing !== null && audio.current) {
      if (paused) { void audio.current.play(); setPaused(false); } else { audio.current.pause(); setPaused(true); }
      return;
    }
    play(0, ayahs);
  };

  const goTo = (target: number) => {
    if (!Number.isInteger(target) || target < 1 || target > LAST_PAGE) return;
    stop(); setPage(target);
  };

  const current = ayahs.find(ayah => ayah.number === playing);
  const pageSurahs: any[] = data?.surahs || [];
  const surahOfPage = pageSurahs[pageSurahs.length - 1];

  return <div className="mx-auto max-w-4xl space-y-4">
    <header className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-center gap-3">
        <BookOpen className="h-6 w-6 text-emerald-700" />
        <div className="flex-1"><h1 className="text-xl font-bold text-slate-900">Le Saint Coran</h1>
          <p className="text-xs text-slate-500">Mushaf de Médine (Hafs) · traduction de Muhammad Hamidullah</p></div>
        <p dir="rtl" lang="ar" className="font-arabic text-2xl text-emerald-800">القرآن الكريم</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs font-medium text-slate-700">Sourate
          <select value={surahOfPage?.number || ''} onChange={e => { const s = surahs.find(item => item.number === Number(e.target.value)); if (s) goTo(s.startPage); }} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm">
            {!surahs.length && <option value="">Chargement…</option>}
            {surahs.map(s => <option key={s.number} value={s.number}>{s.number}. {s.transliteration} — {s.name.replace(/^سُورَةُ\s*/, '')} ({s.verses} versets)</option>)}
          </select></label>
        <label className="text-xs font-medium text-slate-700">Récitateur
          <select value={reciter} onChange={e => changeReciter(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm">
            {RECITERS.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Affichage" className="flex rounded-lg border border-slate-200 p-0.5">
          {MODES.map(([value, label]) => <button key={value} role="tab" aria-selected={mode === value} onClick={() => setMode(value)} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${mode === value ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>)}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={togglePlay} disabled={!ayahs.length} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white disabled:opacity-50">
            {playing !== null && !paused ? <><Pause className="h-4 w-4" />Pause</> : <><Play className="h-4 w-4" />{playing !== null ? 'Reprendre' : 'Écouter la page'}</>}</button>
          {playing !== null && <button onClick={stop} aria-label="Arrêter" className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3"><Square className="h-4 w-4" /></button>}
        </div>
      </div>
      {current && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Récitation : sourate {pageSurahs.find(s => s.number === current.surah)?.transliteration || current.surah}, verset {current.ayah}</p>}
    </header>

    <nav className="flex items-center justify-between gap-2" aria-label="Pages">
      {/* The Mushaf reads right to left: the next page is on the left. */}
      <button onClick={() => goTo(page + 1)} disabled={page >= LAST_PAGE} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-40"><ChevronLeft className="h-4 w-4" />Page suivante</button>
      <form onSubmit={e => { e.preventDefault(); goTo(Number(pageInput)); }} className="flex items-center gap-1 text-sm text-slate-600">
        Page <input value={pageInput} onChange={e => setPageInput(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" aria-label="Numéro de page" className="w-14 rounded-lg border border-slate-200 p-1.5 text-center" /> / {LAST_PAGE}
        {data && <span className="ml-2 hidden text-xs sm:inline">· Juz {data.juz}</span>}
      </form>
      <button onClick={() => goTo(page - 1)} disabled={page <= 1} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-40">Page précédente<ChevronRight className="h-4 w-4" /></button>
    </nav>

    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

    {mode === 'mushaf' && !imageFailed ? <figure className={`${card} flex justify-center bg-[#fffdf6] p-2`}>
      <img key={page} src={mushafImage(page)} alt={`Page ${page} du Mushaf de Médine`} referrerPolicy="no-referrer" onError={() => setImageFailed(true)} className="h-auto w-full max-w-[622px] select-none" draggable={false} />
    </figure> : <section className={`${card} bg-[#fffdf6]`}>
      {mode === 'mushaf' && imageFailed && <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">L’image de la page n’a pas pu être chargée : le texte est affiché à la place.</p>}
      {!data ? <p className="text-sm text-slate-500">Chargement…</p> : <div className="space-y-1">
        {ayahs.map(ayah => <div key={ayah.number}>
          {ayah.ayah === 1 && <div className="my-4 text-center">
            <p dir="rtl" lang="ar" className="rounded-xl border border-emerald-200 bg-emerald-50 py-2 font-arabic text-2xl text-emerald-900">{pageSurahs.find(s => s.number === ayah.surah)?.name}</p>
            <p className="mt-1 text-xs text-slate-500">{pageSurahs.find(s => s.number === ayah.surah)?.transliteration} · {pageSurahs.find(s => s.number === ayah.surah)?.revelation}</p>
            {ayah.surah !== 1 && ayah.surah !== 9 && <p dir="rtl" lang="ar" className="mt-3 font-arabic text-2xl text-slate-800">{BASMALA}</p>}
          </div>}
          <button type="button" onClick={() => play(ayahs.indexOf(ayah), ayahs)} title="Écouter à partir de ce verset"
            className={`block w-full rounded-xl px-3 py-2 text-left transition-colors ${playing === ayah.number ? 'bg-emerald-100 ring-1 ring-emerald-300' : 'hover:bg-amber-50'}`}>
            <p dir="rtl" lang="ar" className="text-right font-arabic text-[1.65rem] leading-[2.6] text-slate-900">{ayah.arabic} <span className="mx-1 inline-grid h-8 min-w-8 place-items-center rounded-full border border-emerald-600 px-1 text-base text-emerald-800">{arabicDigits(ayah.ayah)}</span>{ayah.sajda && <span className="mr-1 text-sm text-amber-700">۩</span>}</p>
            {mode !== 'arabic' && <p className="mt-1 text-sm leading-relaxed text-slate-700"><span className="mr-1 font-semibold text-emerald-800">{ayah.surah}:{ayah.ayah}</span>{ayah.french}</p>}
          </button>
        </div>)}
      </div>}
    </section>}
  </div>;
}
