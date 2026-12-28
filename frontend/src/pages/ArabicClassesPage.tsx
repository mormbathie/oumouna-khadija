import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, FileText, Lock, LockOpen, NotebookPen, Pencil, Plus, Printer, Sparkles, Trash2, Users } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { t } from '../i18n';
import { EXAM_KINDS, examTypeLabel } from '../utils/grading';
import { schoolMarks } from '../utils/schoolMarks';
import { downloadSchoolDocuments, printSchoolDocumentsLater } from '../utils/schoolDocuments';
import { REPORT_CSS } from '../utils/reportCss';
import { ARABIC_CARD_TITLE, ARABIC_REPORT_CSS, arabicAppreciation, arabicReportCardHtml } from '../utils/arabicReportCard';

type ArabicClass = { id: string; name: string; level: string; teacherId: string | null; teacherName: string | null; pupils: number };
type Pupil = { id: string; firstName: string; lastName: string; matricule: string; frenchClass: string | null; groupName?: string | null };
type Tab = 'pupils' | 'attendance' | 'marks' | 'cards';

const TERMS = [{ value: 'TRIMESTRE_1', label: '1er trimestre' }, { value: 'TRIMESTRE_2', label: '2e trimestre' }, { value: 'TRIMESTRE_3', label: '3e trimestre' }];
const STATUSES = [
  { value: 'PRESENT', label: 'Présent', tone: 'border-emerald-500 bg-emerald-50 text-emerald-800' },
  { value: 'ABSENT', label: 'Absent', tone: 'border-rose-500 bg-rose-50 text-rose-800' },
  { value: 'LATE', label: 'Retard', tone: 'border-amber-500 bg-amber-50 text-amber-800' },
  { value: 'EXCUSED', label: 'Excusé', tone: 'border-sky-500 bg-sky-50 text-sky-800' },
];
const errorText = (e: any) => { const m = e?.response?.data?.message; return (Array.isArray(m) ? m.join(', ') : m) || e?.message || t('An error occurred.'); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const input = 'mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm';

/**
 * Arabic classes (CI arabe…): their own teacher and pupils, independent of the French class and never billed;
 * roll call, Arabic marks and report cards ranked within the Arabic class.
 */
export function ArabicClassesPage() {
  const { user } = useAuth();
  const direction = (user?.roles || []).some((role: string) => ['ADMIN', 'DIRECTEUR'].includes(role));
  const [classes, setClasses] = useState<ArabicClass[]>([]);
  const [classId, setClassId] = useState('');
  const [detail, setDetail] = useState<{ name: string; level: string; academicYearId: string; students: Pupil[] } | null>(null);
  const [tab, setTab] = useState<Tab>('pupils');
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ id?: string; name: string; level: string; teacherId: string } | null>(null);
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([]);

  const loadClasses = useCallback(async () => {
    try {
      const rows: ArabicClass[] = (await api.get('/arabic-classes')).data;
      setClasses(rows);
      setClassId(current => rows.some(row => row.id === current) ? current : rows[0]?.id || '');
    } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void loadClasses(); if (direction) api.get('/arabic-classes/teachers').then(r => setTeachers(r.data)).catch(() => setTeachers([])); }, [loadClasses, direction]);
  const loadDetail = useCallback(async () => {
    if (!classId) { setDetail(null); return; }
    try { setDetail((await api.get(`/arabic-classes/${classId}`)).data); } catch (e) { setError(errorText(e)); }
  }, [classId]);
  useEffect(() => { void loadDetail(); }, [loadDetail]);

  const run = async (action: () => Promise<any>, done?: string) => {
    setBusy(true); setError(''); setMessage('');
    try { const result = await action(); if (done || result?.message) setMessage(done || result.message); return result; }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const saveClass = async () => {
    if (!form) return;
    const body = { name: form.name, level: form.level, teacherId: form.teacherId || null };
    const saved = await run(() => form.id ? api.put(`/arabic-classes/${form.id}`, body).then(r => r.data) : api.post('/arabic-classes', body).then(r => r.data), t('Classe d’arabe enregistrée.'));
    if (saved) { setForm(null); await loadClasses(); setClassId(saved.id); await loadDetail(); }
  };
  const removeClass = async () => {
    const room = classes.find(c => c.id === classId);
    if (!room || !window.confirm(t('Supprimer la classe d’arabe {0} ? Ses élèves la quittent (une classe qui a des notes ne peut pas être supprimée).', [room.name]))) return;
    if (await run(() => api.delete(`/arabic-classes/${room.id}`), t('Classe d’arabe supprimée.'))) await loadClasses();
  };

  const current = classes.find(c => c.id === classId);
  return <div className="mx-auto max-w-6xl space-y-4">
    <div>
      <h2 className="text-2xl font-bold">{t('Classes d’arabe')}</h2>
      <p className="text-sm text-slate-600">{t('Chaque classe d’arabe a son enseignant et ses élèves, indépendamment de leur classe de français. Elle n’est jamais facturée : frais et factures restent ceux de la classe de français.')}</p>
    </div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

    <section className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
      {classes.length > 0 ? <label className="text-sm">{t('Classe d’arabe')}
        <select value={classId} onChange={e => { setClassId(e.target.value); setMessage(''); }} className="mt-1 block min-w-56 rounded-lg border border-slate-200 bg-white p-2">
          {classes.map(c => <option key={c.id} value={c.id}>{c.name} · {c.pupils} {t('élèves')}{c.teacherName ? ` · ${c.teacherName}` : ''}</option>)}
        </select></label>
        : <p className="text-sm text-slate-500">{direction ? t('Aucune classe d’arabe : créez la première.') : t('Aucune classe d’arabe ne vous est affectée.')}</p>}
      {direction && <div className="flex flex-wrap gap-2">
        <button onClick={() => setForm({ name: '', level: '', teacherId: '' })} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white"><Plus className="h-4 w-4" />{t('Nouvelle classe d’arabe')}</button>
        {current && <button onClick={() => setForm({ id: current.id, name: current.name, level: current.level, teacherId: current.teacherId || '' })} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm"><Pencil className="h-4 w-4" />{t('Modifier')}</button>}
        {current && <button onClick={() => void removeClass()} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-sm text-rose-700"><Trash2 className="h-4 w-4" />{t('Supprimer')}</button>}
      </div>}
    </section>

    {form && direction && <section className="rounded-2xl border-2 border-emerald-200 bg-white p-4 shadow-sm">
      <h3 className="font-bold">{form.id ? t('Modifier la classe d’arabe') : t('Nouvelle classe d’arabe')}</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="text-sm">{t('Nom')}<input value={form.name} maxLength={60} placeholder={t('Ex. CI arabe')} onChange={e => setForm({ ...form, name: e.target.value })} className={input} /></label>
        <label className="text-sm">{t('Niveau')}<input value={form.level} maxLength={20} placeholder="CI" onChange={e => setForm({ ...form, level: e.target.value })} className={input} /></label>
        <label className="text-sm">{t('Enseignant')}<select value={form.teacherId} onChange={e => setForm({ ...form, teacherId: e.target.value })} className={input}><option value="">{t('Aucun')}</option>{teachers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </div>
      <div className="mt-3 flex gap-2">
        <button disabled={busy} onClick={() => void saveClass()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Enregistrer')}</button>
        <button onClick={() => setForm(null)} className="rounded-lg border px-4 py-2 text-sm">{t('Annuler')}</button>
      </div>
    </section>}

    {current && detail && <>
      <div className="flex flex-wrap gap-2">
        {([['pupils', Users, 'Élèves'], ['attendance', CalendarCheck, 'Appel'], ['marks', NotebookPen, 'Notes'], ['cards', FileText, 'Bulletins']] as const).map(([key, Icon, label]) =>
          <button key={key} onClick={() => { setTab(key); setMessage(''); setError(''); }} className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold ${tab === key ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'bg-white'}`}><Icon className="h-4 w-4" />{t(label)}</button>)}
      </div>
      {tab === 'pupils' && <PupilsTab classId={classId} detail={detail} direction={direction} busy={busy} run={run} reload={async () => { await loadDetail(); await loadClasses(); }} />}
      {tab === 'attendance' && <AttendanceTab classId={classId} run={run} busy={busy} />}
      {tab === 'marks' && <MarksTab classId={classId} pupils={detail.students} direction={direction} run={run} busy={busy} />}
      {tab === 'cards' && <CardsTab classId={classId} className={current.name} direction={direction} run={run} busy={busy} />}
    </>}
  </div>;
}

type RunFn = (action: () => Promise<any>, done?: string) => Promise<any>;

function PupilsTab({ classId, detail, direction, busy, run, reload }: { classId: string; detail: { students: Pupil[] }; direction: boolean; busy: boolean; run: RunFn; reload: () => Promise<void> }) {
  const [choosing, setChoosing] = useState(false);
  const [all, setAll] = useState<any[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState(''), [french, setFrench] = useState('');
  const open = async () => {
    const rows = await run(() => api.get('/arabic-classes/pupils').then(r => r.data));
    if (!rows) return;
    setAll(rows); setChosen(new Set(detail.students.map(s => s.id))); setChoosing(true);
  };
  const frenchClasses = useMemo(() => [...new Set(all.map(p => p.frenchClass))], [all]);
  const shown = all.filter(p => (!french || p.frenchClass === french) && (!search || `${p.firstName} ${p.lastName} ${p.matricule}`.toLowerCase().includes(search.toLowerCase())));
  const toggle = (id: string) => setChosen(set => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const save = async () => {
    if (await run(() => api.put(`/arabic-classes/${classId}/students`, { studentIds: [...chosen] }).then(r => r.data), t('Élèves de la classe d’arabe enregistrés.'))) { setChoosing(false); await reload(); }
  };
  return <section className="rounded-2xl bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">{t('Élèves ({0})', [detail.students.length])}</h3>
      {direction && !choosing && <button onClick={() => void open()} className="rounded-lg border border-emerald-600 px-3 py-2 text-sm font-semibold text-emerald-800">{t('Choisir les élèves')}</button>}
    </div>
    {!choosing && <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
      {detail.students.map(s => <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm"><span className="font-medium">{s.lastName} {s.firstName}</span><span className="text-xs text-slate-500">{s.groupName && <span className="me-1 rounded bg-violet-50 px-1.5 py-0.5 font-medium text-violet-800">{s.groupName}</span>}{s.frenchClass || '—'} · {s.matricule}</span></li>)}
      {!detail.students.length && <li className="p-4 text-center text-sm text-slate-500">{t('Aucun élève dans cette classe d’arabe.')}</li>}
    </ul>}
    {choosing && <div className="mt-3">
      <p className="text-xs text-slate-500">{t('Cochez les élèves de la classe d’arabe. Un élève coché quitte son ancienne classe d’arabe ; ses notes restent dans la classe où elles ont été données.')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <select value={french} onChange={e => setFrench(e.target.value)} className="rounded-lg border border-slate-200 bg-white p-2 text-sm"><option value="">{t('Toutes les classes')}</option>{frenchClasses.map(name => <option key={name} value={name}>{name}</option>)}</select>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Rechercher un élève…')} className="rounded-lg border border-slate-200 p-2 text-sm" />
        <span className="self-center text-sm font-semibold text-emerald-800">{t('{0} choisi(s)', [chosen.size])}</span>
      </div>
      <ul className="mt-2 max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
        {shown.map(p => <li key={p.id}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} />
          <span className="flex-1 font-medium">{p.lastName} {p.firstName}</span>
          <span className="text-xs text-slate-500">{p.frenchClass}{p.arabicClass && p.arabicClassId !== classId ? ` · ${t('déjà en')} ${p.arabicClass}` : ''}</span>
        </label></li>)}
      </ul>
      <div className="mt-3 flex gap-2">
        <button disabled={busy} onClick={() => void save()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Enregistrer')}</button>
        <button onClick={() => setChoosing(false)} className="rounded-lg border px-4 py-2 text-sm">{t('Annuler')}</button>
      </div>
    </div>}
  </section>;
}

function AttendanceTab({ classId, run, busy }: { classId: string; run: RunFn; busy: boolean }) {
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState<any[]>([]);
  const load = useCallback(async () => {
    const sheet = await run(() => api.get(`/arabic-classes/${classId}/attendance`, { params: { date } }).then(r => r.data));
    if (sheet) setRows(sheet.students.map((s: any) => ({ ...s, status: s.status || 'PRESENT' })));
  }, [classId, date]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  const save = () => run(() => api.post(`/arabic-classes/${classId}/attendance`, { date, records: rows.map(r => ({ studentId: r.id, status: r.status, remarks: r.remarks })) }).then(r => r.data), t('Appel enregistré.'));
  return <section className="rounded-2xl bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="text-sm">{t('Date')}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} className="mt-1 block rounded-lg border border-slate-200 p-2" /></label>
      <p className="text-xs text-slate-500">{t('Appel de la classe d’arabe, distinct de celui de la classe de français.')}</p>
    </div>
    <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
      {rows.map((row, index) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <span className="text-sm font-medium">{row.lastName} {row.firstName} <span className="text-xs font-normal text-slate-500">· {row.frenchClass || '—'}</span></span>
        <div className="flex flex-wrap gap-1">{STATUSES.map(s => <button key={s.value} onClick={() => setRows(list => list.map((r, i) => i === index ? { ...r, status: s.value } : r))} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${row.status === s.value ? s.tone : 'border-slate-200 text-slate-500'}`}>{t(s.label)}</button>)}</div>
      </li>)}
      {!rows.length && <li className="p-4 text-center text-sm text-slate-500">{t('Aucun élève dans cette classe d’arabe.')}</li>}
    </ul>
    {rows.length > 0 && <button disabled={busy} onClick={() => void save()} className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Enregistrer l’appel')}</button>}
  </section>;
}

function useLock(classId: string, term: string, run: RunFn) {
  const [lock, setLock] = useState<{ locked: boolean; lockedByName: string | null; lockedAt: string | null } | null>(null);
  useEffect(() => { api.get(`/arabic-classes/${classId}/lock`, { params: { term } }).then(r => setLock(r.data)).catch(() => setLock(null)); }, [classId, term]);
  const toggle = async () => {
    const locked = !lock?.locked;
    if (!window.confirm(locked ? t('Verrouiller les notes de ce trimestre ? Plus personne ne pourra les modifier jusqu’au déverrouillage.') : t('Déverrouiller les notes de ce trimestre ?'))) return;
    const next = await run(() => api.post(`/arabic-classes/${classId}/lock`, { term, locked }).then(r => r.data), locked ? t('Notes verrouillées.') : t('Notes déverrouillées.'));
    if (next) setLock(next);
  };
  return { lock, toggle };
}

function MarksTab({ classId, pupils, direction, run, busy }: { classId: string; pupils: Pupil[]; direction: boolean; run: RunFn; busy: boolean }) {
  const [term, setTerm] = useState('TRIMESTRE_1');
  const [subjects, setSubjects] = useState<any[]>([]);
  const [subjectId, setSubjectId] = useState('');
  const [kind, setKind] = useState('COMPOSITION'), [number, setNumber] = useState(1);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [evaluations, setEvaluations] = useState<any[]>([]);
  const examType = `${kind}_${number}`;
  const { lock, toggle } = useLock(classId, term, run);
  useEffect(() => { api.get(`/arabic-classes/${classId}/subjects`).then(r => { setSubjects(r.data); setSubjectId(r.data[0]?.id || ''); }).catch(() => setSubjects([])); }, [classId]);
  const load = useCallback(async () => {
    if (!subjectId) return;
    const sheet = await run(() => api.get(`/arabic-classes/${classId}/marks`, { params: { subjectId, term, examType } }).then(r => r.data));
    if (!sheet) return;
    setScores(Object.fromEntries(sheet.marks.map((m: any) => [m.studentId, String(m.score)])));
    setEvaluations(sheet.evaluations);
  }, [classId, subjectId, term, examType]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  const subject = subjects.find(s => s.id === subjectId);
  const save = async () => {
    if (await run(() => api.post(`/arabic-classes/${classId}/marks`, { subjectId, term, examType, grades: pupils.map(p => ({ studentId: p.id, score: scores[p.id] ?? '' })) }).then(r => r.data))) await load();
  };
  if (!subjects.length) return <section className="rounded-2xl bg-white p-4 text-sm text-slate-600 shadow-sm">{t('Aucune matière d’arabe pour ce niveau. La direction en crée dans Classes & matières, avec « Notée dans : la classe d’arabe ».')}</section>;
  return <section className="rounded-2xl bg-white p-4 shadow-sm">
    <div className="grid gap-3 sm:grid-cols-4">
      <label className="text-sm">{t('Trimestre')}<select value={term} onChange={e => setTerm(e.target.value)} className={input}>{TERMS.map(x => <option key={x.value} value={x.value}>{t(x.label)}</option>)}</select></label>
      <label className="text-sm">{t('Matière')}<select value={subjectId} onChange={e => setSubjectId(e.target.value)} className={input}>{subjects.map(s => <option key={s.id} value={s.id}>{s.name} ({t('sur')} {s.maxScore})</option>)}</select></label>
      <label className="text-sm">{t('Évaluation')}<select value={kind} onChange={e => setKind(e.target.value)} className={input}>{EXAM_KINDS.map(k => <option key={k.value} value={k.value}>{t(k.label)}</option>)}</select></label>
      <label className="text-sm">{t('Numéro')}<select value={number} onChange={e => setNumber(Number(e.target.value))} className={input}>{Array.from({ length: 12 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}</select></label>
    </div>
    {evaluations.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{evaluations.map(ev => <button key={ev.examType} onClick={() => { const [k, n] = ev.examType.split('_'); setKind(k); setNumber(Number(n) || 1); }} className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${ev.examType === examType ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'text-slate-600'}`}>{examTypeLabel(ev.examType)} ({ev.count})</button>)}</div>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-slate-500">{kind === 'COMPOSITION' ? t('Compte dans la moyenne du bulletin.') : t('Ne compte pas dans la moyenne (seules les compositions comptent).')}</p>
      {direction && <button onClick={() => void toggle()} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold">{lock?.locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}{lock?.locked ? t('Déverrouiller') : t('Verrouiller')}</button>}
    </div>
    {lock?.locked && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t('Notes du trimestre verrouillées par {0}. Demandez à la direction de les déverrouiller pour les modifier.', [lock.lockedByName || ''])}</p>}
    <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
      {pupils.map(p => <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="text-sm font-medium">{p.lastName} {p.firstName}</span>
        <span className="flex items-center gap-1 text-sm"><input inputMode="decimal" disabled={lock?.locked} value={scores[p.id] ?? ''} onChange={e => setScores(s => ({ ...s, [p.id]: e.target.value }))} className="w-20 rounded-lg border border-slate-200 p-1.5 text-right disabled:bg-slate-50" aria-label={`${p.firstName} ${p.lastName}`} /> / {subject?.maxScore}</span>
      </li>)}
    </ul>
    {pupils.length > 0 && <button disabled={busy || lock?.locked} onClick={() => void save()} className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Enregistrer les notes')}</button>}
  </section>;
}

function CardsTab({ classId, className, direction, run, busy }: { classId: string; className: string; direction: boolean; run: RunFn; busy: boolean }) {
  const [term, setTerm] = useState('TRIMESTRE_1');
  const [cards, setCards] = useState<any[]>([]);
  const [progress, setProgress] = useState('');
  const load = useCallback(async () => {
    const rows = await run(() => api.get(`/arabic-classes/${classId}/report-cards`, { params: { term } }).then(r => r.data));
    if (rows) setCards(rows);
  }, [classId, term]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  const generate = async () => { if (await run(() => api.post(`/arabic-classes/${classId}/report-cards`, { term }).then(r => r.data))) await load(); };
  const year = () => cards[0]?.academicYear?.name || '2026/2027';
  // Alphabetical order, one A4 page each, with the director's stamp and signature.
  const pages = async (only?: string) => {
    const marks = await schoolMarks();
    const list = [...cards].filter(c => !only || c.studentId === only).sort((a, b) => `${a.student.lastName} ${a.student.firstName}`.localeCompare(`${b.student.lastName} ${b.student.firstName}`, 'fr'));
    const out: string[] = [];
    for (const [index, card] of list.entries()) {
      out.push(arabicReportCardHtml((await api.get(`/arabic-classes/${classId}/report-cards/${card.studentId}`, { params: { term } })).data, marks));
      setProgress(t('{0} / {1} bulletins', [index + 1, list.length]));
    }
    setProgress('');
    return out;
  };
  const title = ARABIC_CARD_TITLE;
  const css = REPORT_CSS + ARABIC_REPORT_CSS;
  return <section className="rounded-2xl bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="text-sm">{t('Trimestre')}<select value={term} onChange={e => setTerm(e.target.value)} className="mt-1 block rounded-lg border border-slate-200 bg-white p-2">{TERMS.map(x => <option key={x.value} value={x.value}>{t(x.label)}</option>)}</select></label>
      <div className="flex flex-wrap items-center gap-2">
        {progress && <span className="text-xs text-slate-500">{progress}</span>}
        <button disabled={!cards.length || busy} onClick={() => void run(() => printSchoolDocumentsLater(title, () => pages(), year(), css))} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Printer className="h-3.5 w-3.5" />{t('Imprimer tous les bulletins')}</button>
        <button disabled={!cards.length || busy} onClick={() => void run(async () => downloadSchoolDocuments(title, await pages(), `bulletins-arabe-${className.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, '-')}-${term}.pdf`, year(), css))} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50"><FileText className="h-3.5 w-3.5" />{t('Tous les bulletins en PDF')}</button>
        {direction && <button disabled={busy} onClick={() => void generate()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Sparkles className="h-3.5 w-3.5" />{t('Générer / recalculer les bulletins')}</button>}
      </div>
    </div>
    <p className="mt-2 text-xs text-slate-500">{t('Le bulletin d’arabe se calcule sur les compositions des matières d’arabe ; le rang est donné dans la classe d’arabe.')}</p>
    <div className="mt-3 overflow-x-auto">
    <table className="w-full min-w-[520px] text-left text-sm">
      <thead className="border-b text-xs uppercase text-slate-500"><tr><th className="py-2">{t('Rang')}</th><th>{t('Élève')}</th><th>{t('Moyenne')}</th><th>{t('Appréciation')}</th><th /></tr></thead>
      <tbody className="divide-y divide-slate-100">
        {cards.map(card => <tr key={card.id}>
          <td className="py-2 font-bold">{card.rank ?? '—'}</td>
          <td>{card.student.lastName} {card.student.firstName}</td>
          <td className="font-semibold">{card.overallAverage} / 10</td>
          <td className="text-xs text-slate-600" dir="rtl" lang="ar">{arabicAppreciation(card.appreciation)}</td>
          <td className="text-right"><button onClick={() => void run(() => printSchoolDocumentsLater(title, () => pages(card.studentId), year(), css))} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs"><Printer className="h-3 w-3" />{t('Imprimer')}</button></td>
        </tr>)}
        {!cards.length && <tr><td colSpan={5} className="py-4 text-center text-slate-500">{t('Aucun bulletin d’arabe pour ce trimestre.')}</td></tr>}
      </tbody>
    </table>
    </div>
  </section>;
}

/**
 * Marks and report cards of one Arabic class, shown in the « Notes & bulletins » page when an Arabic class is
 * chosen there (as for a French class): the teacher of the class, or of a group of it, marks only their pupils.
 */
export function ArabicGradesPanel({ classId, tab }: { classId: string; tab: 'entry' | 'report_cards' }) {
  const { user } = useAuth();
  const direction = (user?.roles || []).some((role: string) => ['ADMIN', 'DIRECTEUR'].includes(role));
  const [detail, setDetail] = useState<{ name: string; students: Pupil[]; groups?: { id: string; name: string }[]; groupOnly?: boolean } | null>(null);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setDetail(null); setError(''); setMessage('');
    api.get(`/arabic-classes/${classId}`).then(r => { if (active) setDetail(r.data); }).catch(e => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [classId]);
  const run: RunFn = async (action, done) => {
    setBusy(true); setError(''); setMessage('');
    try { const result = await action(); if (done || result?.message) setMessage(done || result.message); return result; }
    catch (e) { setError(errorText(e)); return null; }
    finally { setBusy(false); }
  };
  return <div className="space-y-3">
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {detail?.groupOnly && detail.groups?.length ? <p className="rounded-lg bg-violet-50 p-3 text-sm text-violet-900">{t('Vous voyez votre groupe :')} <b>{detail.groups.map(g => g.name).join(', ')}</b></p> : null}
    {!detail && !error && <p className="text-sm text-slate-500">{t('Chargement…')}</p>}
    {detail && (detail.students.length === 0
      ? <section className="rounded-2xl bg-white p-4 text-sm text-slate-600 shadow-sm">{t('Aucun élève dans cette classe d’arabe.')}</section>
      : tab === 'entry'
        ? <MarksTab classId={classId} pupils={detail.students} direction={direction} run={run} busy={busy} />
        : <CardsTab classId={classId} className={detail.name} direction={direction} run={run} busy={busy} />)}
  </div>;
}
