import { useState } from 'react';
import { Clock3, Plus, Trash2 } from 'lucide-react';
import { staffAttendanceApi } from '../services/api';

// Timetables of the staff who clock in: elementary, preschool and Quran circles (halkha).
// Each day has no session, one session or two (morning and afternoon / evening).

export type Session = { start: string; end: string; label?: string; index?: number };
export const GROUPS: { key: string; label: string }[] = [
  { key: 'ELEMENTARY', label: 'Élémentaire' }, { key: 'PRESCHOOL', label: 'Préscolaire' }, { key: 'HALKHA', label: 'Halkha' },
];
export const groupLabel = (key?: string | null) => GROUPS.find(group => group.key === key)?.label || '';
// Monday first, as on a school timetable.
const DAYS = [1, 2, 3, 4, 5, 6, 0];
const DAY_NAMES = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
export const hour = (time: string) => time.replace(':', 'h');
export const sessionsText = (sessions: Session[]) => sessions.length ? sessions.map(session => `${hour(session.start)} – ${hour(session.end)}`).join(' · ') : 'Repos';

/** Days with the same hours shown together: "Lundi – Jeudi : 7h45 – 16h15". */
export function weekLines(week: Session[][]) {
  const lines: { days: string; text: string }[] = [];
  let run: number[] = [];
  const flush = () => {
    if (!run.length) return;
    const text = sessionsText(week[run[0]] || []);
    lines.push({ days: run.length > 1 ? `${DAY_NAMES[run[0]]} – ${DAY_NAMES[run.at(-1)!]}` : DAY_NAMES[run[0]], text });
    run = [];
  };
  for (const day of DAYS) {
    if (run.length && sessionsText(week[day] || []) !== sessionsText(week[run[0]] || [])) flush();
    run.push(day);
  }
  flush();
  return lines.filter(line => line.text !== 'Repos');
}

/** A staff member's week, read only (home page, profile). */
export function WeekSchedule({ schedule, className = '' }: { schedule: { label: string; week: Session[][] }; className?: string }) {
  return <section className={`rounded-2xl border border-stone-200 bg-white p-4 ${className}`}>
    <h3 className="flex items-center gap-2 text-sm font-bold text-stone-900"><Clock3 className="h-4 w-4 text-amber-700"/>Mes horaires · {schedule.label}</h3>
    <ul className="mt-2 space-y-1 text-sm">{weekLines(schedule.week).map(line => <li key={line.days} className="flex flex-wrap justify-between gap-x-3"><span className="text-stone-500">{line.days}</span><b className="tabular-nums text-stone-800">{line.text}</b></li>)}</ul>
  </section>;
}

/** The direction edits the three timetables. */
export function WorkScheduleEditor({ schedules, onSaved }: { schedules: Record<string, Session[][]>; onSaved: (message: string) => void }) {
  const [draft, setDraft] = useState<Record<string, Session[][]>>(() => JSON.parse(JSON.stringify(schedules)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (group: string, day: number, sessions: Session[]) => setDraft(current => ({ ...current, [group]: current[group].map((value, index) => index === day ? sessions : value) }));
  const clean = () => Object.fromEntries(Object.entries(draft).map(([group, week]) => [group, week.map(day => day.map(({ start, end }) => ({ start, end })))]));
  const save = async (reset = false) => {
    if (reset && !window.confirm('Revenir aux horaires de l’école (élémentaire, préscolaire, halkha) ?')) return;
    setBusy(true); setError('');
    try {
      const result = await staffAttendanceApi.updateSchedules(reset ? { reset: true } : { schedules: clean() });
      setDraft(JSON.parse(JSON.stringify(result.schedules)));
      onSaved(reset ? 'Horaires de l’école rétablis.' : 'Horaires enregistrés.');
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  const input = 'w-[5.5rem] rounded-lg border border-stone-200 px-1.5 py-1 text-sm tabular-nums';
  return <div className="space-y-4">
    <p className="text-sm text-stone-600">Chaque jour peut avoir une séance ou deux (matin, puis après-midi ou soir). Chaque séance se pointe à l’arrivée et au départ ; le retard se compte depuis le début de la séance. Un jour sans séance est un jour de repos pour cet horaire.</p>
    <div className="grid gap-4 lg:grid-cols-3">{GROUPS.map(group => <div key={group.key} className="rounded-xl border border-stone-200 p-3">
      <h4 className="font-semibold text-stone-900">{group.label}</h4>
      <ul className="mt-2 divide-y divide-stone-100">{DAYS.map(day => {
        const sessions = draft[group.key]?.[day] || [];
        return <li key={day} className="py-2">
          <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium text-stone-700">{DAY_NAMES[day]}</span>
            {sessions.length < 2 && <button type="button" onClick={() => change(group.key, day, [...sessions, sessions.length ? { start: '14:30', end: '17:00' } : { start: '08:00', end: '12:00' }])} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-amber-800 hover:bg-amber-50"><Plus className="h-3.5 w-3.5"/>Séance</button>}</div>
          {!sessions.length && <p className="text-xs text-stone-400">Repos</p>}
          {sessions.map((session, index) => <div key={index} className="mt-1 flex items-center gap-1.5">
            <input type="time" aria-label={`${group.label} ${DAY_NAMES[day]} début`} value={session.start} onChange={e => change(group.key, day, sessions.map((s, i) => i === index ? { ...s, start: e.target.value } : s))} className={input}/>
            <span className="text-stone-400">–</span>
            <input type="time" aria-label={`${group.label} ${DAY_NAMES[day]} fin`} value={session.end} onChange={e => change(group.key, day, sessions.map((s, i) => i === index ? { ...s, end: e.target.value } : s))} className={input}/>
            <button type="button" aria-label="Retirer la séance" onClick={() => change(group.key, day, sessions.filter((_, i) => i !== index))} className="rounded-md p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-700"><Trash2 className="h-4 w-4"/></button>
          </div>)}
        </li>;
      })}</ul>
    </div>)}</div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white">{busy ? 'Enregistrement…' : 'Enregistrer les horaires'}</button>
      <button type="button" disabled={busy} onClick={() => void save(true)} className="rounded-lg border border-stone-200 px-4 py-2 text-sm font-semibold text-stone-700">Horaires de l’école</button></div>
  </div>;
}

const hm = (value: string) => new Date(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dakar' }).replace(':', 'h');
/** A day's clockings in words: "8h31 → 12h02 · Après-midi 14h40 → …". */
export function clockingParts(record: any) {
  if (!record) return '';
  const second = record.secondInAt || record.secondOutAt;
  const part = (label: string, arrival?: string | null, departure?: string | null) => `${label}${arrival ? hm(arrival) : '—'} → ${departure ? hm(departure) : '…'}`;
  const parts: string[] = [];
  if (record.checkInAt || record.checkOutAt) parts.push(part(second ? 'Matin ' : '', record.checkInAt, record.checkOutAt));
  if (second) parts.push(part(record.scheduleGroup === 'HALKHA' ? 'Soir ' : 'Après-midi ', record.secondInAt, record.secondOutAt));
  return parts.join(' · ');
}
