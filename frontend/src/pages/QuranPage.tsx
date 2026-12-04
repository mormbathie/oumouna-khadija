import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bookmark, BookmarkCheck, ChevronsLeft, Layers, ListOrdered, Pause, Play, Settings2, Square, StickyNote, X } from 'lucide-react';
import '@fontsource/amiri-quran/arabic-400.css';
import { quranApi } from '../services/api';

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
// The app's service worker keeps every page read once, so it opens instantly next time (even offline).
const mushafImage = (page: number) => `https://quran.ksu.edu.sa/png_big/${page}.png`;

type Mode = 'mushaf' | 'bilingual' | 'arabic';
type Sheet = 'surahs' | 'juz' | 'pages' | 'settings' | null;
const MODES: [Mode, string][] = [['mushaf', 'Mushaf de Médine'], ['bilingual', 'Arabe + français'], ['arabic', 'Arabe seul']];
const JUZ_NAMES = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر', 'الحادي عشر', 'الثاني عشر', 'الثالث عشر', 'الرابع عشر', 'الخامس عشر', 'السادس عشر', 'السابع عشر', 'الثامن عشر', 'التاسع عشر', 'العشرون', 'الحادي والعشرون', 'الثاني والعشرون', 'الثالث والعشرون', 'الرابع والعشرون', 'الخامس والعشرون', 'السادس والعشرون', 'السابع والعشرون', 'الثامن والعشرون', 'التاسع والعشرون', 'الثلاثون'];
const arabicDigits = (n: number) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
const shortName = (name = '') => name.replace(/^سُورَةُ\s*/, '');

const stored = <T,>(key: string, fallback: T, valid: (value: any) => boolean): T => {
  try { const raw = localStorage.getItem(key); const value = raw === null ? null : JSON.parse(raw); return valid(value) ? value : fallback; } catch { return fallback; }
};
const store = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private browsing */ } };
const validPage = (v: any) => Number.isInteger(v) && v >= 1 && v <= LAST_PAGE;

// Kept for the whole session: going back to a page, or to the reader, costs nothing.
const pages = new Map<number, Promise<any>>();
const loadPage = (page: number) => {
  if (!pages.has(page)) pages.set(page, quranApi.page(page).catch(error => { pages.delete(page); throw error; }));
  return pages.get(page)!;
};
const INDEX_KEY = 'oumouna.quran.index.v1';
let indexPromise: Promise<{ surahs: any[]; juz: any[] }> | null = null;
const loadIndex = () => indexPromise ||= quranApi.index().then(result => { store(INDEX_KEY, result); return result; }).catch(error => { indexPromise = null; throw error; });

export function QuranPage() {
  const navigate = useNavigate();
  const [index, setIndex] = useState<{ surahs: any[]; juz: any[] } | null>(() => stored(INDEX_KEY, null, v => Array.isArray(v?.surahs) && v.surahs.length === 114 && Array.isArray(v?.juz)));
  const [page, setPage] = useState<number>(() => stored('oumouna.quran.page', 1, validPage));
  const [mode, setMode] = useState<Mode>(() => stored('oumouna.quran.mode', 'mushaf', v => MODES.some(([m]) => m === v)));
  const [reciter, setReciter] = useState<string>(() => stored('oumouna.quran.reciter', RECITERS[0].id, v => RECITERS.some(r => r.id === v)));
  const [bookmark, setBookmark] = useState<number | null>(() => stored('oumouna.quran.bookmark', null, validPage));
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [filter, setFilter] = useState('');
  const [pageInput, setPageInput] = useState(String(page));
  const [playing, setPlaying] = useState<number | null>(null); // global number of the verse being recited
  const [paused, setPaused] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const continueOnPage = useRef<number | null>(null); // after the last verse of a page, recitation continues on the next one
  const touch = useRef<{ x: number; y: number } | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);

  useEffect(() => { loadIndex().then(setIndex).catch(e => { if (!index) setError(e?.response?.data?.message || 'Le sommaire n’a pas pu être chargé.'); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let active = true;
    setError(''); setImageFailed(false); setLoaded(false); setPageInput(String(page)); store('oumouna.quran.page', page);
    scroller.current?.scrollTo({ top: 0 });
    loadPage(page).then(result => { if (active) setData(result); }).catch(e => { if (active) setError(e?.response?.data?.message || 'La page n’a pas pu être chargée.'); });
    // Get the neighbouring pages ready: turning the page is then immediate.
    const timer = window.setTimeout(() => {
      for (const next of [page + 1, page - 1, page + 2]) {
        if (!validPage(next)) continue;
        void loadPage(next).catch(() => undefined);
        if (mode === 'mushaf') { const image = new Image(); image.referrerPolicy = 'no-referrer'; image.src = mushafImage(next); }
      }
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [page, mode]);
  useEffect(() => store('oumouna.quran.mode', mode), [mode]);
  useEffect(() => store('oumouna.quran.reciter', reciter), [reciter]);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 2200); return () => window.clearTimeout(timer); }, [notice]);

  const ayahs: any[] = useMemo(() => (data?.page === page ? data.ayahs : []) || [], [data, page]);

  const stop = useCallback(() => {
    audio.current?.pause();
    audio.current = null; continueOnPage.current = null;
    setPlaying(null); setPaused(false);
  }, []);
  useEffect(() => stop, [stop]);

  const play = useCallback((position: number, list: any[]) => {
    const ayah = list[position];
    audio.current?.pause();
    if (!ayah) return;
    const sound = new Audio(audioUrl(reciter, ayah.number));
    audio.current = sound;
    setPlaying(ayah.number); setPaused(false);
    // The next verse is fetched while this one is recited.
    if (list[position + 1]) { const next = new Audio(); next.preload = 'auto'; next.src = audioUrl(reciter, list[position + 1].number); }
    sound.onended = () => {
      if (audio.current !== sound) return;
      if (position + 1 < list.length) play(position + 1, list);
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
    const position = ayahs.findIndex(ayah => ayah.number === playing);
    audio.current?.pause(); audio.current = null;
    restartFrom.current = position >= 0 ? position : null;
    setReciter(id);
  };
  useEffect(() => {
    if (restartFrom.current === null) return;
    const position = restartFrom.current; restartFrom.current = null;
    play(position, ayahs);
  }, [play, ayahs]);

  const togglePlay = () => {
    if (playing !== null && audio.current) {
      if (paused) { void audio.current.play(); setPaused(false); } else { audio.current.pause(); setPaused(true); }
      return;
    }
    play(0, ayahs);
  };

  const goTo = useCallback((target: number) => {
    if (!validPage(target)) return;
    stop(); setSheet(null); setPage(target);
  }, [stop]);

  // The Mushaf reads right to left: the next page comes from the left, as in a printed Mushaf.
  const onTouchStart = (event: TouchEvent) => { touch.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; };
  const onTouchEnd = (event: TouchEvent) => {
    const start = touch.current; touch.current = null;
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.x, dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    goTo(dx > 0 ? page + 1 : page - 1);
  };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (sheet || (event.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      if (event.key === 'ArrowLeft') goTo(page + 1);
      if (event.key === 'ArrowRight') goTo(page - 1);
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [page, sheet, goTo]);

  const surahs = index?.surahs || [];
  const juzList = index?.juz || [];
  const surahOfPage = [...surahs].reverse().find(s => s.startPage <= page);
  const juzOfPage = [...juzList].reverse().find(j => j.startPage <= page);
  const current = ayahs.find(ayah => ayah.number === playing);
  const pageSurahs: any[] = data?.page === page ? data.surahs : [];
  const close = () => (window.history.length > 1 ? navigate(-1) : navigate('/'));
  const saveBookmark = () => { store('oumouna.quran.bookmark', page); setBookmark(page); setNotice(`Signet enregistré : page ${page}`); };
  const shownSurahs = surahs.filter(s => {
    const needle = filter.trim().toLowerCase();
    return !needle || String(s.number) === needle || s.transliteration.toLowerCase().includes(needle) || s.name.includes(filter.trim());
  });

  const tool = 'flex min-h-12 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium text-stone-100 active:bg-white/10 disabled:opacity-40';

  return <div className="fixed inset-0 z-[60] flex flex-col bg-[#fbf6e9] lg:relative lg:inset-auto lg:z-auto lg:mx-auto lg:h-[calc(100dvh-8.5rem)] lg:max-w-3xl lg:overflow-hidden lg:rounded-2xl lg:border lg:border-[#e8e0cb] lg:shadow-sm">
    {/* Top bar: juz, page and surah, as in a printed Mushaf. */}
    <header className="flex items-center gap-2 bg-[#2f2f2c] px-2 pb-2 text-stone-100" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
      <button type="button" onClick={close} aria-label="Fermer le Coran" className="grid h-10 w-10 place-items-center rounded-lg active:bg-white/10 lg:hidden"><ChevronsLeft className="h-5 w-5" /></button>
      <p dir="rtl" lang="ar" className="min-w-0 flex-1 truncate text-right font-arabic text-lg">{surahOfPage ? `سورة ${shortName(surahOfPage.name)}` : ''}</p>
      <span className="shrink-0 rounded-md bg-white/10 px-2 py-0.5 text-sm tabular-nums">{arabicDigits(page)}</span>
      <p dir="rtl" lang="ar" className="min-w-0 flex-1 truncate font-arabic text-lg">{juzOfPage ? `الجزء ${JUZ_NAMES[juzOfPage.number - 1]}` : ''}</p>
    </header>
    {(current || error || notice) && <p role={error ? 'alert' : 'status'} className={`px-3 py-1.5 text-center text-xs ${error ? 'bg-rose-100 text-rose-800' : 'bg-emerald-50 text-emerald-900'}`}>
      {error || notice || `Récitation : ${pageSurahs.find(s => s.number === current.surah)?.transliteration || current.surah}, verset ${current.ayah} · ${RECITERS.find(r => r.id === reciter)?.name}`}</p>}

    {/* The page: swipe right for the next page, left for the previous one. */}
    <main ref={scroller} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={() => { touch.current = null; }}
      // Horizontal gestures belong to the reader (page turn); vertical scrolling and pinch-zoom stay with the browser.
      style={{ touchAction: 'pan-y pinch-zoom' }} className={`relative min-h-0 flex-1 ${mode === 'mushaf' && !imageFailed ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain'}`}>
      {mode === 'mushaf' && !imageFailed ? <>
        {!loaded && <div className="absolute inset-0 grid place-items-center text-sm text-stone-500">Chargement de la page…</div>}
        <img key={page} src={mushafImage(page)} alt={`Page ${page} du Mushaf de Médine`} referrerPolicy="no-referrer" decoding="async" fetchPriority="high"
          onLoad={() => setLoaded(true)} onError={() => setImageFailed(true)} draggable={false}
          className={`mx-auto h-full w-full select-none object-contain transition-opacity duration-150 ${loaded ? 'opacity-100' : 'opacity-0'}`} />
      </> : <div className="mx-auto max-w-3xl px-3 py-3">
        {mode === 'mushaf' && imageFailed && <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">L’image de la page n’a pas pu être chargée : le texte est affiché à la place.</p>}
        {!ayahs.length ? <p className="p-6 text-center text-sm text-stone-500">Chargement…</p> : ayahs.map(ayah => <div key={ayah.number}>
          {ayah.ayah === 1 && <div className="my-4 text-center">
            <p dir="rtl" lang="ar" className="rounded-xl border border-emerald-200 bg-emerald-50 py-2 font-arabic text-2xl text-emerald-900">{pageSurahs.find(s => s.number === ayah.surah)?.name}</p>
            <p className="mt-1 text-xs text-stone-500">{pageSurahs.find(s => s.number === ayah.surah)?.transliteration} · {pageSurahs.find(s => s.number === ayah.surah)?.revelation}</p>
            {ayah.surah !== 1 && ayah.surah !== 9 && <p dir="rtl" lang="ar" className="mt-3 font-arabic text-2xl text-stone-800">{BASMALA}</p>}
          </div>}
          <button type="button" onClick={() => play(ayahs.indexOf(ayah), ayahs)} title="Écouter à partir de ce verset"
            className={`block w-full rounded-xl px-3 py-2 text-left transition-colors ${playing === ayah.number ? 'bg-emerald-100 ring-1 ring-emerald-300' : 'active:bg-amber-50 lg:hover:bg-amber-50'}`}>
            <p dir="rtl" lang="ar" className="text-right font-arabic text-[1.65rem] leading-[2.6] text-stone-900">{ayah.arabic} <span className="mx-1 inline-grid h-8 min-w-8 place-items-center rounded-full border border-emerald-600 px-1 text-base text-emerald-800">{arabicDigits(ayah.ayah)}</span>{ayah.sajda && <span className="mr-1 text-sm text-amber-700">۩</span>}</p>
            {mode !== 'arabic' && <p className="mt-1 text-sm leading-relaxed text-stone-700"><span className="mr-1 font-semibold text-emerald-800">{ayah.surah}:{ayah.ayah}</span>{ayah.french}</p>}
          </button>
        </div>)}
      </div>}
    </main>

    {/* Toolbar, within thumb reach. */}
    <nav aria-label="Outils du Coran" className="grid grid-cols-4 border-t border-black/20 bg-[#2f2f2c]" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <button type="button" className={tool} onClick={() => { setFilter(''); setSheet('surahs'); }}><ListOrdered className="h-5 w-5" />Sourates</button>
      <button type="button" className={tool} onClick={() => setSheet('juz')}><Layers className="h-5 w-5" />Juz</button>
      <button type="button" className={tool} onClick={() => setSheet('pages')}><StickyNote className="h-5 w-5" />Pages</button>
      <button type="button" className={tool} onClick={() => setSheet('settings')}><Settings2 className="h-5 w-5" />Réglages</button>
      <button type="button" className={tool} onClick={saveBookmark}>{bookmark === page ? <BookmarkCheck className="h-5 w-5 text-amber-300" /> : <Bookmark className="h-5 w-5" />}Marquer</button>
      <button type="button" className={tool} disabled={!bookmark} onClick={() => bookmark && goTo(bookmark)}><BookmarkCheck className="h-5 w-5" />{bookmark ? `Signet p. ${bookmark}` : 'Signet'}</button>
      <button type="button" className={tool} disabled={!ayahs.length} onClick={togglePlay}>{playing !== null && !paused ? <Pause className="h-5 w-5 text-emerald-300" /> : <Play className="h-5 w-5" />}{playing !== null && !paused ? 'Pause' : playing !== null ? 'Reprendre' : 'Écouter'}</button>
      <button type="button" className={tool} disabled={playing === null} onClick={stop}><Square className="h-5 w-5" />Arrêter</button>
    </nav>

    {sheet && <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 lg:items-center" onClick={() => setSheet(null)}>
      <section role="dialog" aria-modal="true" onClick={event => event.stopPropagation()} className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-[#fdf9ee] shadow-2xl lg:rounded-2xl" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <header className="flex items-center justify-between bg-[#2f2f2c] px-4 py-3 text-stone-100">
          <h2 className="font-semibold">{sheet === 'surahs' ? 'Sourates — الفهرس' : sheet === 'juz' ? 'Juz — الأجزاء' : sheet === 'pages' ? 'Aller à une page' : 'Réglages'}</h2>
          <button type="button" onClick={() => setSheet(null)} aria-label="Fermer" className="grid h-9 w-9 place-items-center rounded-lg active:bg-white/10"><X className="h-5 w-5" /></button>
        </header>

        {sheet === 'surahs' && <>
          <div className="border-b border-[#e8e0cb] p-2"><input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Numéro ou nom de la sourate…" className="w-full rounded-lg border border-[#e8e0cb] bg-white px-3 py-2 text-sm" /></div>
          <ul className="flex-1 overflow-y-auto overscroll-contain">
            {!surahs.length && <li className="p-6 text-center text-sm text-stone-500">Chargement…</li>}
            {shownSurahs.map(s => <li key={s.number}><button type="button" onClick={() => goTo(s.startPage)}
              className={`flex w-full items-center gap-3 border-b border-[#efe6cf] px-3 py-2 text-left active:bg-amber-50 ${surahOfPage?.number === s.number ? 'bg-amber-50' : ''}`}>
              <span className="w-10 shrink-0 rounded-md bg-[#2f2f2c] py-1 text-center text-sm tabular-nums text-white">{s.startPage}</span>
              <span className="flex w-16 shrink-0 flex-col items-center text-[11px] text-stone-600"><span aria-hidden>{s.revelation === 'Médinoise' ? '🕌' : '🕋'}</span>{s.revelation}</span>
              <span className="w-14 shrink-0 text-center text-xs text-stone-600">{s.verses} v.</span>
              <span className="min-w-0 flex-1 text-right"><span dir="rtl" lang="ar" className="block truncate font-arabic text-2xl text-stone-900">{shortName(s.name)}</span><span className="block truncate text-[11px] text-stone-500">{s.transliteration}</span></span>
              <span className="w-8 shrink-0 text-center text-sm font-semibold tabular-nums text-stone-700">{s.number}</span>
            </button></li>)}
          </ul>
        </>}

        {sheet === 'juz' && <ul className="flex-1 overflow-y-auto overscroll-contain">
          {juzList.map(j => <li key={j.number}><button type="button" onClick={() => goTo(j.startPage)}
            className={`flex w-full items-center gap-3 border-b border-[#efe6cf] px-3 py-2.5 text-left active:bg-amber-50 ${juzOfPage?.number === j.number ? 'bg-amber-50' : ''}`}>
            <span className="w-10 shrink-0 rounded-md bg-[#2f2f2c] py-1 text-center text-sm tabular-nums text-white">{j.startPage}</span>
            <span className="min-w-0 flex-1 text-xs text-stone-600">{surahs[j.surah - 1]?.transliteration}, verset {j.ayah}</span>
            <span dir="rtl" lang="ar" className="font-arabic text-xl text-stone-900">الجزء {JUZ_NAMES[j.number - 1]}</span>
            <span className="w-8 shrink-0 text-center text-sm font-semibold tabular-nums text-stone-700">{j.number}</span>
          </button></li>)}
        </ul>}

        {sheet === 'pages' && <form className="space-y-4 p-4" onSubmit={event => { event.preventDefault(); goTo(Number(pageInput)); }}>
          <input type="range" min={1} max={LAST_PAGE} value={Number(pageInput) || 1} onChange={event => setPageInput(event.target.value)} className="w-full accent-emerald-700" dir="rtl" aria-label="Choisir la page" />
          <div className="flex items-center gap-2">
            <input value={pageInput} onChange={event => setPageInput(event.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" aria-label="Numéro de page" className="w-24 rounded-lg border border-[#e8e0cb] bg-white p-2 text-center text-lg tabular-nums" />
            <span className="text-sm text-stone-600">/ {LAST_PAGE}</span>
            <button type="submit" className="ml-auto rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white">Ouvrir</button>
          </div>
        </form>}

        {sheet === 'settings' && <div className="space-y-4 p-4">
          <fieldset><legend className="text-xs font-medium text-stone-600">Affichage</legend>
            <div className="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-[#e8e0cb] bg-white p-1">
              {MODES.map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`rounded-md px-2 py-2 text-xs font-semibold ${mode === value ? 'bg-emerald-700 text-white' : 'text-stone-700'}`}>{label}</button>)}
            </div></fieldset>
          <label className="block text-xs font-medium text-stone-600">Récitateur
            <select value={reciter} onChange={event => changeReciter(event.target.value)} className="mt-1 w-full rounded-lg border border-[#e8e0cb] bg-white p-2.5 text-sm">
              {RECITERS.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></label>
          <p className="text-xs text-stone-500">Mushaf de Médine (Hafs) · traduction de Muhammad Hamidullah. Glissez le doigt vers la droite pour la page suivante, vers la gauche pour la précédente.</p>
        </div>}
      </section>
    </div>}
  </div>;
}
