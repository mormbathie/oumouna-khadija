import { escapeHtml, printSchoolDocument } from './schoolDocuments';
import { t } from '../i18n';
import { WEEK } from './week';

export type Slot = { id: string; weekday: number; start: string; end: string; subject: string; room?: string | null; groupName?: string | null; teacherId?: string | null; teacherName?: string | null; classKind: 'FR' | 'AR'; classId: string; className: string };

/** Monday to Saturday, and Sunday only when a course is placed on it. */
export const daysShown = (slots: Slot[]) => WEEK.filter(w => w.day !== 0 || slots.some(s => s.weekday === 0));
export const byDay = (slots: Slot[], day: number) => slots.filter(s => s.weekday === day).sort((a, b) => a.start.localeCompare(b.start));
export const minutesOf = (slot: { start: string; end: string }) => (Number(slot.end.slice(0, 2)) * 60 + Number(slot.end.slice(3))) - (Number(slot.start.slice(0, 2)) * 60 + Number(slot.start.slice(3)));
export const hours = (minutes: number) => `${Math.floor(minutes / 60)} h${minutes % 60 ? String(minutes % 60).padStart(2, '0') : ''}`;

/** Prints a week (a class's or a teacher's) on one A4 page: one column per day. */
export function printTimetable(title: string, slots: Slot[], show: 'teacher' | 'class') {
  const days = daysShown(slots);
  const cell = (s: Slot) => `<div style="border:1px solid #cbd5e1;border-radius:4px;padding:4px;margin-bottom:4px"><b>${escapeHtml(s.start)} – ${escapeHtml(s.end)}</b><br>${escapeHtml(s.subject)}${s.groupName ? ` · ${escapeHtml(s.groupName)}` : ''}<br><span class="muted">${escapeHtml(show === 'teacher' ? s.teacherName || '' : s.className)}${s.room ? ` · ${escapeHtml(s.room)}` : ''}</span></div>`;
  const total = slots.reduce((sum, s) => sum + minutesOf(s), 0);
  const body = `<table style="table-layout:fixed;font-size:10.5px"><thead><tr>${days.map(d => `<th>${escapeHtml(t(d.long))}</th>`).join('')}</tr></thead><tbody><tr>${days.map(d => `<td style="vertical-align:top">${byDay(slots, d.day).map(cell).join('') || '<span class="muted">—</span>'}</td>`).join('')}</tr></tbody></table><p class="muted">${escapeHtml(t('{0} cours · {1} par semaine', [slots.length, hours(total)]))}</p>`;
  printSchoolDocument(title, body);
}
