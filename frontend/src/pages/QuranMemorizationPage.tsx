import { useEffect, useMemo, useState } from 'react';
import { useLiveReload } from '../live/LiveContext';
import { BookOpenText, Printer, Search, X } from 'lucide-react';
import { classesApi, quranMemorizationApi } from '../services/api';
import { quranCircles as allCircles } from '../config/quranCircles';
import { useAuth } from '../auth/AuthContext';
import { SURAHS } from '../config/quranSurahs';
import { escapeHtml, printSchoolDocument } from '../utils/schoolDocuments';

const card = 'rounded-2xl border border-[#e8e0cb] bg-white p-5 shadow-[0_1px_2px_rgba(48,51,31,0.04),0_8px_24px_-12px_rgba(48,51,31,0.12)]';
const inputClass = 'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500';
const arabicFont = { fontFamily: '"Amiri","Scheherazade New","Noto Naskh Arabic",serif' };

export const STATUS = {
  MEMORIZED: { label: 'Mémorisée', tile: 'border-emerald-300 bg-emerald-50', badge: 'bg-emerald-100 text-emerald-800' },
  LEARNING: { label: 'En cours', tile: 'border-amber-300 bg-amber-50', badge: 'bg-amber-100 text-amber-800' },
  REVIEW: { label: 'À revoir', tile: 'border-rose-300 bg-rose-50', badge: 'bg-rose-100 text-rose-800' },
} as const;
export const APPRECIATIONS: Record<string, string> = { EXCELLENT: 'Excellent', TRES_BIEN: 'Très bien', BIEN: 'Bien', PASSABLE: 'Passable', INSUFFISANT: 'Insuffisant' };
type StatusKey = keyof typeof STATUS;

// Pupils start with Al-Fatiha, then learn from An-Nas back towards Al-Baqara.
const LEARNING_ORDER = [1, ...Array.from({ length: 113 }, (_, index) => 114 - index)];
const isJuzAmma = (surah: number) => surah === 1 || surah >= 78;
const frDate = (value?: string | null) => value ? new Date(value).toLocaleDateString('fr-FR', { timeZone: 'UTC' }) : '—';

function Progress({ value, total, label }: { value: number; total: number; label: string }) {
  const percent = total ? Math.round((value / total) * 100) : 0;
  return <div className="flex items-center gap-2" title={`${label} : ${value} / ${total}`}>
    <div className="h-2 w-24 overflow-hidden rounded-full bg-[#efe3c4]" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={total}><div className="h-full rounded-full bg-[#b8861a]" style={{ width: `${percent}%` }} /></div>
    <span className="text-xs text-stone-600" style={{ fontVariantNumeric: 'tabular-nums' }}>{value}/{total}</span>
  </div>;
}

/** Printable sheet for the parents: every surah recited, with status, appreciation and date. */
export function printMemorizationSheet(sheet: any) {
  const { student, entries, summary } = sheet;
  const rows = [...entries].sort((a: any, b: any) => LEARNING_ORDER.indexOf(a.surah) - LEARNING_ORDER.indexOf(b.surah)).map((entry: any) => {
    const [number, arabic, name, ayahs] = SURAHS[entry.surah - 1];
    return `<tr><td>${number}</td><td>${escapeHtml(name)}</td><td dir="rtl" style="font-size:14px">${escapeHtml(arabic)}</td><td>${ayahs}</td><td>${escapeHtml(STATUS[entry.status as StatusKey]?.label || entry.status)}</td><td>${escapeHtml(APPRECIATIONS[entry.appreciation] || '—')}</td><td>${escapeHtml(frDate(entry.recitedAt))}</td><td>${escapeHtml(entry.comment || '')}</td></tr>`;
  }).join('');
  printSchoolDocument('Fiche de mémorisation du Coran', `<h3>${escapeHtml(student.firstName)} ${escapeHtml(student.lastName)}</h3><p>Matricule : ${escapeHtml(student.matricule)} · Classe : ${escapeHtml(student.classroom?.name || '—')}${student.quranCircle ? ` · Halkha : <span dir="rtl">${escapeHtml(student.quranCircle)}</span>` : ''}</p><p><b>${summary.memorized}</b> sourate(s) mémorisée(s) (${summary.ayahsMemorized} versets) · Juz’ Amma : ${summary.juzAmma}/${summary.juzAmmaTotal} · En cours : ${summary.learning} · À revoir : ${summary.review}</p>${rows ? `<table><thead><tr><th>N°</th><th>Sourate</th><th>السورة</th><th>Versets</th><th>Statut</th><th>Appréciation</th><th>Récitée le</th><th>Observation</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>Aucune sourate enregistrée pour le moment.</p>'}<div class="signatures"><span>L’enseignant coranique</span><span>La direction</span><span>Le parent</span></div>`);
}

function StudentSheet({ studentId, onClose, onSaved, canEditLevel }: { studentId: string; onClose: () => void; onSaved: () => void; canEditLevel: boolean }) {
  const [level, setLevel] = useState<string | null>(null);
  const [levelSaving, setLevelSaving] = useState(false);
  const [sheet, setSheet] = useState<any>(null);
  const [scope, setScope] = useState<'juz' | 'all'>('juz');
  const [selected, setSelected] = useState<number | null>(null);
  const [form, setForm] = useState<{ status: string; appreciation: string; comment: string; recitedAt: string }>({ status: '', appreciation: '', comment: '', recitedAt: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { quranMemorizationApi.student(studentId).then(setSheet).catch(() => setError('Impossible de charger la fiche.')); }, [studentId]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const bySurah = useMemo(() => new Map<number, any>((sheet?.entries || []).map((entry: any) => [entry.surah, entry])), [sheet]);
  const list = LEARNING_ORDER.filter(surah => scope === 'all' || isJuzAmma(surah));

  const select = (surah: number) => {
    const entry = bySurah.get(surah);
    setSelected(surah);
    setError('');
    setForm({ status: entry?.status || 'MEMORIZED', appreciation: entry?.appreciation || '', comment: entry?.comment || '', recitedAt: entry?.recitedAt ? entry.recitedAt.slice(0, 10) : new Date().toISOString().slice(0, 10) });
  };
  const save = async (status: string | null) => {
    if (!selected) return;
    setSaving(true); setError('');
    try {
      const result = await quranMemorizationApi.setSurah(studentId, selected, status ? { status, appreciation: form.appreciation || null, comment: form.comment || null, recitedAt: form.recitedAt || null } : { status: null });
      setSheet(result);
      setSelected(null);
      onSaved();
    } catch (requestError: any) {
      setError(requestError?.response?.data?.message || 'Enregistrement impossible.');
    } finally { setSaving(false); }
  };

  const selectedSurah = selected ? SURAHS[selected - 1] : null;
  return <div className="fixed inset-0 z-50 flex justify-end bg-black/30" role="dialog" aria-modal="true" aria-label="Fiche de mémorisation" onClick={onClose}>
    <div className="flex h-full w-full max-w-3xl flex-col overflow-hidden bg-[#fffdf8] shadow-2xl" onClick={event => event.stopPropagation()}>
      <header className="flex items-start justify-between gap-3 border-b border-[#e8e0cb] p-5">
        {sheet ? <div className="min-w-0">
          <h2 className="text-lg font-bold text-[#30331f]">{sheet.student.firstName} {sheet.student.lastName}</h2>
          <p className="text-xs text-stone-500">{sheet.student.matricule} · {sheet.student.classroom?.name || 'Sans classe'}{sheet.student.quranCircle ? <> · <span dir="rtl">{sheet.student.quranCircle}</span></> : null}</p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">{sheet.summary.memorized} mémorisée(s) · {sheet.summary.ayahsMemorized} versets</span>
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">{sheet.summary.learning} en cours</span>
            <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-800">{sheet.summary.review} à revoir</span>
            <span className="rounded-full bg-[#efe3c4] px-2.5 py-0.5 font-semibold text-[#6b5b26]">Juz’ Amma {sheet.summary.juzAmma}/{sheet.summary.juzAmmaTotal}</span>
          </div>
        </div> : <p className="text-sm text-stone-500">Chargement…</p>}
        <div className="flex shrink-0 gap-2">
          {sheet && <button type="button" onClick={() => printMemorizationSheet(sheet)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#d9cba3] px-3 py-1.5 text-sm font-semibold text-[#30331f] hover:bg-[#fbf7ec]"><Printer className="h-4 w-4" />Fiche parent</button>}
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-2 text-stone-500 hover:bg-stone-100"><X className="h-5 w-5" /></button>
        </div>
      </header>

      {sheet && <div className="flex flex-wrap items-end gap-2 border-b border-[#e8e0cb] px-5 py-3">
        <label className="min-w-0 flex-1 text-xs font-medium text-stone-600">Niveau / étape de mémorisation
          {canEditLevel ? <input value={level ?? sheet.student.quranLevel ?? ''} onChange={event => setLevel(event.target.value)} maxLength={400} placeholder="Ex. : Juz’ Amma terminé, en cours de Sourate Al-Mulk" className="mt-1 w-full rounded-lg border border-[#e8e0cb] bg-white px-3 py-2 text-sm" />
            : <p className="mt-1 text-sm font-semibold text-[#30331f]">{sheet.student.quranLevel || 'Non renseigné'}</p>}</label>
        {canEditLevel && level !== null && level !== (sheet.student.quranLevel ?? '') && <button type="button" disabled={levelSaving} onClick={async () => {
          setLevelSaving(true); setError('');
          try { setSheet(await quranMemorizationApi.setLevel(studentId, level)); setLevel(null); onSaved(); }
          catch (requestError: any) { setError(requestError?.response?.data?.message || 'Enregistrement impossible.'); }
          finally { setLevelSaving(false); }
        }} className="rounded-lg bg-[#8a6a14] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{levelSaving ? 'Enregistrement…' : 'Enregistrer le niveau'}</button>}
      </div>}

      {selectedSurah && <div className="border-b border-[#e8e0cb] bg-[#f7f3e8] p-4">
        <div className="mb-3 flex items-baseline justify-between gap-2"><p className="font-semibold text-stone-900">{selectedSurah[0]}. {selectedSurah[2]} <span className="text-xs font-normal text-stone-500">· {selectedSurah[3]} versets</span></p><span className="text-xl text-[#30331f]" dir="rtl" lang="ar" style={arabicFont}>{selectedSurah[1]}</span></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <fieldset className="sm:col-span-3"><legend className="mb-1 text-xs font-semibold text-stone-600">Statut</legend>
            <div className="flex flex-wrap gap-2">{(Object.keys(STATUS) as StatusKey[]).map(key => <button key={key} type="button" aria-pressed={form.status === key} onClick={() => setForm({ ...form, status: key })} className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${form.status === key ? `${STATUS[key].tile} ring-2 ring-[#b8861a]` : 'border-stone-200 bg-white text-stone-600'}`}>{STATUS[key].label}</button>)}</div>
          </fieldset>
          <label className="text-xs font-semibold text-stone-600">Appréciation<select value={form.appreciation} onChange={event => setForm({ ...form, appreciation: event.target.value })} className={`${inputClass} mt-1`}><option value="">—</option>{Object.entries(APPRECIATIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="text-xs font-semibold text-stone-600">Récitée le<input type="date" value={form.recitedAt} max={new Date().toISOString().slice(0, 10)} onChange={event => setForm({ ...form, recitedAt: event.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className="text-xs font-semibold text-stone-600 sm:col-span-1">Observation<input value={form.comment} maxLength={500} onChange={event => setForm({ ...form, comment: event.target.value })} placeholder="Tajwid, fluidité…" className={`${inputClass} mt-1`} /></label>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {bySurah.has(selected!) && <button type="button" disabled={saving} onClick={() => void save(null)} className="mr-auto rounded-lg px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-50">Effacer</button>}
          <button type="button" onClick={() => setSelected(null)} className="rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm font-semibold text-stone-600">Annuler</button>
          <button type="button" disabled={saving || !form.status} onClick={() => void save(form.status)} className="rounded-lg bg-[#30331f] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[#3d4128] disabled:opacity-50">{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </div>}

      <div className="flex items-center justify-between gap-2 px-5 pt-4">
        <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-sm">{([['juz', 'Al-Fatiha + Juz’ Amma'], ['all', 'Tout le Coran']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)} className={`rounded-md px-3 py-1 font-semibold ${scope === key ? 'bg-[#30331f] text-white' : 'text-stone-600'}`}>{label}</button>)}</div>
        <p className="text-xs text-stone-500">Cliquez sur une sourate pour noter la récitation</p>
      </div>
      <ul className="grid flex-1 grid-cols-2 content-start gap-2 overflow-auto p-5 sm:grid-cols-3 lg:grid-cols-4">
        {list.map(surah => {
          const [number, arabic, name, ayahs] = SURAHS[surah - 1];
          const entry = bySurah.get(surah);
          const status = entry ? STATUS[entry.status as StatusKey] : null;
          return <li key={surah}><button type="button" onClick={() => select(surah)} aria-pressed={selected === surah} className={`w-full rounded-xl border p-2.5 text-left transition hover:shadow-sm ${status ? status.tile : 'border-stone-200 bg-white'} ${selected === surah ? 'ring-2 ring-[#b8861a]' : ''}`}>
            <span className="flex items-baseline justify-between gap-1"><span className="text-[11px] font-semibold text-stone-500">{number}</span><span className="truncate text-base text-[#30331f]" dir="rtl" lang="ar" style={arabicFont}>{arabic}</span></span>
            <span className="block truncate text-xs font-semibold text-stone-800">{name}</span>
            <span className="mt-1 flex items-center justify-between gap-1 text-[10px] text-stone-500"><span>{ayahs} v.</span>{status && <span className={`rounded px-1.5 py-0.5 font-semibold ${status.badge}`}>{status.label}</span>}</span>
          </button></li>;
        })}
      </ul>
    </div>
  </div>;
}

export function QuranMemorizationPage() {
  const { hasRole } = useAuth();
  // An oustaz follows the pupils of his halkhas only.
  const oustaz = hasRole(['OUSTAZ']) && !hasRole(['ADMIN', 'DIRECTEUR', 'ENSEIGNANT']);
  const canEditLevel = hasRole(['ADMIN', 'DIRECTEUR', 'OUSTAZ']);
  const [mine, setMine] = useState<string[] | null>(null);
  const quranCircles: readonly string[] = oustaz ? (mine || []) : allCircles;
  const [data, setData] = useState<any>(null);
  const [classes, setClasses] = useState<any[]>([]);
  const [classroomId, setClassroomId] = useState('');
  const [circle, setCircle] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = () => quranMemorizationApi.overview({ classroomId: classroomId || undefined, quranCircle: circle || undefined }).then(setData).catch(() => setError('Impossible de charger la progression.'));
  useEffect(() => {
    if (oustaz) { quranMemorizationApi.myCircles().then(result => setMine(result.circles || [])).catch(() => setMine([])); return; }
    classesApi.getAll().then(setClasses).catch(() => setClasses([]));
  }, [oustaz]);
  // For an oustaz, the classes of his pupils (the class list is for the administration).
  useEffect(() => {
    if (!oustaz || !data) return;
    const byId = new Map<string, any>();
    (data.students || []).forEach((student: any) => { if (student.classroom) byId.set(student.classroom.id, student.classroom); });
    setClasses(current => current.length ? current : [...byId.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'fr')));
  }, [oustaz, data]);
  useEffect(() => { void load(); }, [classroomId, circle]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveReload(() => load());

  const students = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (data?.students || []).filter((student: any) => !needle || `${student.firstName} ${student.lastName} ${student.matricule} ${student.classroom?.name || ''}`.toLocaleLowerCase().includes(needle));
  }, [data, search]);
  const summary = data?.summary;
  const maxAverage = Math.max(1, ...(summary?.byClass || []).map((row: any) => row.average));

  return <div className="mx-auto max-w-7xl space-y-5">
    <div>
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-[#30331f]"><BookOpenText className="h-6 w-6 text-[#8a6a14]" />Mémorisation du Coran</h1>
      <p className="mt-1 text-sm text-stone-600">Suivi du hifz : sourates mémorisées, en cours et à revoir pour chaque élève, avec la progression par classe.</p>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {oustaz && mine && !mine.length && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Aucune halkha ne vous est encore attribuée : demandez à la direction de vous en attribuer une (page Utilisateurs).</p>}

    {summary && <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {[['Élèves suivis', summary.students], ['Sourates mémorisées', summary.totalMemorized], ['Moyenne par élève', summary.averageMemorized.toLocaleString('fr-FR')], ['Juz’ Amma complet', summary.juzAmmaComplete], ['Sourates à revoir', summary.toReview]].map(([label, value]) =>
        <div key={label as string} className={`${card} !p-4`}><p className="text-xs font-medium text-stone-500">{label}</p><p className="mt-1 text-2xl font-bold text-[#30331f]" style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</p></div>)}
    </section>}

    <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className={`${card} xl:col-span-2`}>
        <div className="mb-3 grid gap-2 sm:grid-cols-3">
          <label className="relative sm:col-span-1"><span className="sr-only">Rechercher un élève</span><Search className="absolute left-3 top-2.5 h-4 w-4 text-stone-400" /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Nom, matricule…" className={`${inputClass} pl-9`} /></label>
          <label><span className="sr-only">Classe</span><select value={classroomId} onChange={event => setClassroomId(event.target.value)} className={inputClass}><option value="">Toutes les classes</option>{classes.map(classroom => <option key={classroom.id} value={classroom.id}>{classroom.name}</option>)}</select></label>
          <label><span className="sr-only">Halkha</span><select value={circle} onChange={event => setCircle(event.target.value)} className={inputClass} dir="rtl"><option value="">{oustaz ? 'Toutes mes halkhas' : 'Toutes les halkhas'}</option>{!oustaz && <option value="__NONE__">Sans halkha</option>}{quranCircles.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        </div>
        <div className="max-h-[560px] overflow-auto rounded-xl border border-stone-100">
          {!data ? <p className="p-8 text-center text-sm text-stone-500">Chargement…</p> : !students.length ? <p className="p-8 text-center text-sm text-stone-500">Aucun élève ne correspond.</p> :
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 z-10 bg-[#f7f3e8] text-xs text-stone-600"><tr><th className="px-3 py-2 text-left">Élève</th><th className="px-3 py-2 text-left">Classe</th><th className="px-3 py-2 text-right">Mémorisées</th><th className="px-3 py-2 text-left">Juz’ Amma</th><th className="px-3 py-2 text-left">Dernière récitation</th></tr></thead>
              <tbody className="divide-y divide-stone-100">{students.map((student: any) => <tr key={student.id} onClick={() => setOpenId(student.id)} className="cursor-pointer hover:bg-[#fcfaf4]">
                <td className="px-3 py-2"><button type="button" onClick={() => setOpenId(student.id)} className="text-left font-semibold text-stone-900 hover:underline">{student.firstName} {student.lastName}</button><p className="font-mono text-[11px] text-[#8a6a14]">{student.matricule}</p></td>
                <td className="px-3 py-2 text-stone-600">{student.classroom?.name || '—'}{student.quranCircle && <p className="truncate text-[11px] text-emerald-700" dir="rtl">{student.quranCircle}</p>}</td>
                <td className="px-3 py-2 text-right" style={{ fontVariantNumeric: 'tabular-nums' }}><b className="text-stone-900">{student.memorized}</b><p className="text-[11px] text-stone-500">{student.ayahsMemorized} versets</p>{student.review ? <p><span className="whitespace-nowrap rounded bg-rose-50 px-1 text-[10px] font-semibold text-rose-700">{student.review} à revoir</span></p> : null}</td>
                <td className="px-3 py-2"><Progress value={student.juzAmma} total={student.juzAmmaTotal} label="Juz’ Amma" /></td>
                <td className="px-3 py-2 text-stone-600">{frDate(student.lastRecitedAt)}</td>
              </tr>)}</tbody>
            </table>}
        </div>
      </div>
      <div className={card}>
        <h2 className="font-semibold text-stone-900">Progression par classe</h2>
        <p className="mb-4 text-xs text-stone-500">Nombre moyen de sourates mémorisées par élève</p>
        {!summary?.byClass.length ? <p className="py-6 text-center text-sm text-stone-400">Aucune donnée.</p> :
          <ul className="space-y-3">{summary.byClass.map((row: any) => <li key={row.classroomId || 'none'}>
            <div className="mb-1 flex justify-between gap-2 text-xs"><span className="truncate font-medium text-stone-700">{row.name}</span><span className="shrink-0 text-stone-500" style={{ fontVariantNumeric: 'tabular-nums' }}><b className="text-stone-800">{row.average.toLocaleString('fr-FR')}</b> · {row.students} élèves</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-[#efe3c4]" title={`${row.name} : ${row.average} sourates en moyenne`}><div className="h-full rounded-full bg-[#b8861a]" style={{ width: `${(row.average / maxAverage) * 100}%` }} /></div>
          </li>)}</ul>}
      </div>
    </section>

    {openId && <StudentSheet studentId={openId} onClose={() => setOpenId(null)} onSaved={() => void load()} canEditLevel={canEditLevel} />}
  </div>;
}
