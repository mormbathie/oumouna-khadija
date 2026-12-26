import { Plus } from 'lucide-react';
import { t } from '../i18n';
import { byDay, daysShown, type Slot } from '../utils/timetable';

const tones = ['bg-emerald-50 border-emerald-200', 'bg-sky-50 border-sky-200', 'bg-amber-50 border-amber-200', 'bg-violet-50 border-violet-200', 'bg-rose-50 border-rose-200', 'bg-teal-50 border-teal-200', 'bg-orange-50 border-orange-200'];
const toneOf = (subject: string) => tones[[...subject].reduce((sum, c) => sum + c.charCodeAt(0), 0) % tones.length];

/** A week laid out as one column per day, each course a card (its colour follows the subject). */
export function WeekGrid({ slots, show, onSelect, onAdd }: { slots: Slot[]; show: 'teacher' | 'class'; onSelect?: (slot: Slot) => void; onAdd?: (weekday: number) => void }) {
  const days = daysShown(slots);
  return <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
    {days.map(day => <div key={day.day} className="min-w-0 rounded-xl bg-slate-50 p-2">
      <div className="mb-2 flex items-center justify-between"><p className="text-sm font-bold text-slate-700">{t(day.long)}</p>
        {onAdd && <button onClick={() => onAdd(day.day)} className="rounded-md p-1 text-emerald-700 hover:bg-emerald-100" aria-label={`${t('Ajouter un cours')} · ${t(day.long)}`}><Plus className="h-4 w-4" /></button>}</div>
      <div className="space-y-2">
        {byDay(slots, day.day).map(slot => {
          const content = <><p className="text-xs font-bold">{slot.start} – {slot.end}</p><p className="truncate text-sm font-semibold">{slot.subject}{slot.groupName ? <span className="font-normal"> · {slot.groupName}</span> : null}</p><p className="truncate text-xs text-slate-600">{show === 'teacher' ? slot.teacherName || t('Sans enseignant') : slot.className}{slot.room ? ` · ${slot.room}` : ''}</p></>;
          return onSelect
            ? <button key={slot.id} onClick={() => onSelect(slot)} className={`block w-full rounded-lg border p-2 text-left hover:shadow ${toneOf(slot.subject)}`}>{content}</button>
            : <div key={slot.id} className={`rounded-lg border p-2 ${toneOf(slot.subject)}`}>{content}</div>;
        })}
        {!byDay(slots, day.day).length && <p className="py-2 text-center text-xs text-slate-400">—</p>}
      </div>
    </div>)}
  </div>;
}
