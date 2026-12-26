import { useCallback, useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { t } from '../i18n';
import { WEEK } from '../utils/week';
import { hours, minutesOf, printTimetable, type Slot } from '../utils/timetable';
import { WeekGrid } from '../components/WeekGrid';

const errorMessage = (error: any) => error.response?.data?.message || error.message || t('An error occurred.');
type Draft = { id?: string; weekday: number; start: string; end: string; subject: string; teacherId: string; room: string; groupName: string };
const emptyDraft = (weekday: number): Draft => ({ weekday, start: '08:00', end: '09:00', subject: '', teacherId: '', room: '', groupName: '' });

/**
 * Timetables: each class's week (built by the direction, course by course), each teacher's week read from
 * them, and the signed-in teacher's own. The staff attendance takes each teacher's days from here.
 */
export function TimetablePage() {
  const { user } = useAuth();
  const roles: string[] = user?.roles || [];
  const manager = roles.some(r => ['ADMIN', 'DIRECTEUR'].includes(r));
  const seesTeachers = manager || roles.includes('CONTROLEUR_PRESENCE');
  const teaches = roles.some(r => ['ENSEIGNANT', 'OUSTAZ'].includes(r));
  const [tab, setTab] = useState<'class' | 'teacher' | 'me'>(manager || seesTeachers || !teaches ? 'class' : 'me');
  const [options, setOptions] = useState<any>(null);
  const [classKey, setClassKey] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [summary, setSummary] = useState<{ title: string; minutes: number } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => { api.get('/timetable/options').then(r => { setOptions(r.data); if (r.data.classes[0]) setClassKey(`${r.data.classes[0].kind}:${r.data.classes[0].id}`); if (r.data.teachers[0]) setTeacherId(r.data.teachers[0].id); }).catch(e => setError(errorMessage(e))); }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      if (tab === 'class' && classKey) {
        const [kind, id] = classKey.split(':');
        const data: Slot[] = (await api.get('/timetable/class', { params: { kind, id } })).data;
        setSlots(data);
        setSummary({ title: options?.classes.find((c: any) => `${c.kind}:${c.id}` === classKey)?.name || '', minutes: data.reduce((s, x) => s + minutesOf(x), 0) });
      } else if (tab === 'teacher' && teacherId) {
        const data = (await api.get(`/timetable/teacher/${teacherId}`)).data;
        setSlots(data.slots); setSummary({ title: data.teacher.name, minutes: data.weeklyMinutes });
      } else if (tab === 'me') {
        const data = (await api.get('/timetable/me')).data;
        setSlots(data.slots); setSummary({ title: data.teacher.name, minutes: data.weeklyMinutes });
      } else setSlots([]);
    } catch (e) { setError(errorMessage(e)); }
  }, [tab, classKey, teacherId, options]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft) return;
    setBusy(true); setError(''); setMessage('');
    const [classKind, classId] = classKey.split(':');
    const body = { ...draft, classKind, classId, teacherId: draft.teacherId || null };
    try {
      if (draft.id) await api.patch(`/timetable/slots/${draft.id}`, body); else await api.post('/timetable/slots', body);
      setMessage(t('Cours enregistré.')); setDraft(null); await load();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!draft?.id || !window.confirm(t('Supprimer ce cours de l’emploi du temps ?'))) return;
    setBusy(true);
    try { await api.delete(`/timetable/slots/${draft.id}`); setDraft(null); setMessage(t('Cours supprimé.')); await load(); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  const editable = manager && tab === 'class';
  const printTitle = tab === 'class' ? t('Emploi du temps · {0}', [summary?.title || '']) : t('Emploi du temps de {0}', [summary?.title || '']);
  const input = 'mt-1 w-full rounded-lg border p-2';

  return <div className="mx-auto max-w-7xl space-y-4">
    <div><h2 className="text-2xl font-bold">{t('Emplois du temps')}</h2>
      <p className="text-sm text-slate-600">{t('Emploi du temps de chaque classe, et de chaque enseignant tiré de ceux des classes.')}</p></div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <div className="flex flex-wrap gap-2">
      {(manager || seesTeachers || !teaches) && <button onClick={() => setTab('class')} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${tab === 'class' ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : ''}`}>{t('Par classe')}</button>}
      {seesTeachers && <button onClick={() => setTab('teacher')} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${tab === 'teacher' ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : ''}`}>{t('Par enseignant')}</button>}
      {teaches && <button onClick={() => setTab('me')} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${tab === 'me' ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : ''}`}>{t('Mon emploi du temps')}</button>}
    </div>
    <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        {tab === 'class' && options && <label className="text-sm">{t('Classe')}<select value={classKey} onChange={e => { setClassKey(e.target.value); setDraft(null); }} className="mt-1 block rounded-lg border p-2">{options.classes.map((c: any) => <option key={`${c.kind}:${c.id}`} value={`${c.kind}:${c.id}`}>{c.name}{c.kind === 'AR' ? ` (${t('arabe')})` : ''}</option>)}</select></label>}
        {tab === 'teacher' && options && <label className="text-sm">{t('Enseignant')}<select value={teacherId} onChange={e => setTeacherId(e.target.value)} className="mt-1 block rounded-lg border p-2">{options.teachers.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        {tab === 'me' && <p className="font-semibold">{summary?.title}</p>}
        <div className="flex items-center gap-3"><span className="text-sm text-slate-600">{t('{0} cours · {1} par semaine', [slots.length, hours(summary?.minutes || 0)])}</span>
          <button disabled={!slots.length} onClick={() => printTimetable(printTitle, slots, tab === 'class' ? 'teacher' : 'class')} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"><Printer className="h-4 w-4" />{t('Imprimer / PDF')}</button></div>
      </div>
      {editable && <p className="mb-3 text-xs text-slate-500">{t('Cliquez sur + pour ajouter un cours à un jour, sur un cours pour le modifier. Un enseignant ne peut pas avoir deux cours en même temps ; deux groupes d’une classe (filles / garçons…) peuvent en avoir.')}</p>}
      <WeekGrid slots={slots} show={tab === 'class' ? 'teacher' : 'class'} onAdd={editable ? day => setDraft(emptyDraft(day)) : undefined}
        onSelect={editable ? s => setDraft({ id: s.id, weekday: s.weekday, start: s.start, end: s.end, subject: s.subject, teacherId: s.teacherId || '', room: s.room || '', groupName: s.groupName || '' }) : undefined} />
      {tab !== 'class' && !slots.length && <p className="mt-3 text-sm text-slate-500">{t('Aucun cours dans les emplois du temps des classes pour cet enseignant.')}</p>}
    </section>

    {draft && editable && options && <section className="rounded-2xl border-2 border-emerald-200 bg-white p-4 shadow-sm sm:p-5">
      <h3 className="font-bold">{draft.id ? t('Modifier le cours') : t('Ajouter un cours')} · {options.classes.find((c: any) => `${c.kind}:${c.id}` === classKey)?.name}</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm">{t('Jour')}<select value={draft.weekday} onChange={e => setDraft({ ...draft, weekday: Number(e.target.value) })} className={input}>{WEEK.map(w => <option key={w.day} value={w.day}>{t(w.long)}</option>)}</select></label>
        <label className="text-sm">{t('Début')}<input type="time" value={draft.start} onChange={e => setDraft({ ...draft, start: e.target.value })} className={input} /></label>
        <label className="text-sm">{t('Fin')}<input type="time" value={draft.end} onChange={e => setDraft({ ...draft, end: e.target.value })} className={input} /></label>
        <label className="text-sm">{t('Matière')}<input list="timetable-subjects" value={draft.subject} onChange={e => setDraft({ ...draft, subject: e.target.value })} className={input} /><datalist id="timetable-subjects">{options.subjects.map((s: string) => <option key={s} value={s} />)}</datalist></label>
        <label className="text-sm">{t('Enseignant')}<select value={draft.teacherId} onChange={e => setDraft({ ...draft, teacherId: e.target.value })} className={input}><option value="">{t('Sans enseignant')}</option>{options.teachers.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="text-sm">{t('Salle (facultatif)')}<input value={draft.room} onChange={e => setDraft({ ...draft, room: e.target.value })} className={input} /></label>
        <label className="text-sm">{t('Groupe (facultatif)')}<input value={draft.groupName} onChange={e => setDraft({ ...draft, groupName: e.target.value })} placeholder={t('Ex. Filles')} className={input} /></label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => void save()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">{t('Enregistrer')}</button>
        <button disabled={busy} onClick={() => setDraft(null)} className="rounded-lg border px-4 py-2 text-sm">{t('Annuler')}</button>
        {draft.id && <button disabled={busy} onClick={() => void remove()} className="rounded-lg border border-rose-300 px-4 py-2 text-sm text-rose-700">{t('Supprimer')}</button>}
      </div>
    </section>}
  </div>;
}
