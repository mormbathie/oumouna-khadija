import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, CalendarX2, Printer, Settings2 } from 'lucide-react';
import { islamicApi, staffAttendanceApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { AdhanToggle, HadithCard, PrayerBand, VerseCard, prayerTime, resetIslamicToday, useIslamicToday } from '../components/islamic/IslamicWidgets';
import { escapeHtml, printSchoolDocument } from '../utils/schoolDocuments';

const card = 'rounded-2xl border border-[#e8e0cb] bg-white p-5 shadow-[0_1px_2px_rgba(48,51,31,0.04),0_8px_24px_-12px_rgba(48,51,31,0.12)]';
const COLUMNS: [string, string][] = [['fajr', 'Fajr'], ['sunrise', 'Lever'], ['dhuhr', 'Dhuhr'], ['asr', 'Asr'], ['maghrib', 'Maghrib'], ['isha', 'Isha']];
const longDate = (day: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const shortDate = (day: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const monthTitle = (month: string) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`));

export function IslamicLifePage() {
  const { hasRole } = useAuth();
  const canManage = hasRole(['ADMIN', 'DIRECTEUR']);
  const { data: today, failed } = useIslamicToday();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [timetable, setTimetable] = useState<any>(null);
  const [events, setEvents] = useState<any>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => { islamicApi.prayerTimes(month).then(setTimetable).catch(() => setTimetable(null)); }, [month]);
  const loadEvents = () => islamicApi.events().then(result => { setEvents(result); setDates({}); }).catch(() => setEvents(null));
  useEffect(() => { void loadEvents(); }, []);

  const fail = (requestError: any, fallback: string) => setError(requestError?.response?.data?.message || fallback);

  const addHoliday = async (event: any) => {
    const date = dates[event.key + event.date] || event.date;
    setBusy(event.key); setError(''); setNotice('');
    try {
      await staffAttendanceApi.addHoliday(date, event.name);
      setNotice(`« ${event.name} » ajouté aux jours fériés le ${longDate(date)}.`);
      await loadEvents();
    } catch (requestError) { fail(requestError, 'Impossible d’ajouter le jour férié.'); } finally { setBusy(''); }
  };
  const removeHoliday = async (holiday: any) => {
    if (!window.confirm(`Retirer « ${holiday.name} » du ${longDate(holiday.date)} des jours fériés ?`)) return;
    setBusy(holiday.id); setError(''); setNotice('');
    try { await staffAttendanceApi.removeHoliday(holiday.id); await loadEvents(); } catch (requestError) { fail(requestError, 'Impossible de retirer le jour férié.'); } finally { setBusy(''); }
  };
  const changeAdjustment = async (value: number) => {
    setBusy('adjustment'); setError(''); setNotice('');
    try {
      const result = await islamicApi.setAdjustment(value);
      resetIslamicToday();
      setNotice(`Calendrier hégirien recalé : aujourd’hui est le ${result.hijri.label}. Rechargez la page pour mettre à jour l’en-tête.`);
      await Promise.all([loadEvents(), islamicApi.prayerTimes(month).then(setTimetable)]);
    } catch (requestError) { fail(requestError, 'Impossible d’enregistrer le décalage.'); } finally { setBusy(''); }
  };

  const todayKey = today?.date;
  const printTimetable = () => {
    if (!timetable) return;
    const rows = timetable.days.map((day: any) => `<tr${day.date === todayKey ? ' style="background:#fbf3dc"' : ''}><td>${escapeHtml(shortDate(day.date))}</td><td>${escapeHtml(day.hijri.label)}</td>${COLUMNS.map(([key]) => `<td style="text-align:center">${prayerTime(day.times[key])}</td>`).join('')}</tr>`).join('');
    printSchoolDocument(`Horaires de prière — ${monthTitle(timetable.month)}`, `<p>${escapeHtml(timetable.location.city)} · méthode de la Ligue islamique mondiale, Asr selon l’école malikite.</p><table><thead><tr><th>Jour</th><th>Date hégirienne</th>${COLUMNS.map(([, label]) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`);
  };

  const upcoming = useMemo(() => (events?.events || []).map((event: any) => ({ ...event, past: todayKey ? event.date < todayKey : false })), [events, todayKey]);

  return <div className="mx-auto max-w-7xl space-y-5">
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-[#30331f]">Vie islamique</h1>
      <p className="mt-1 text-sm text-stone-600">Date hégirienne, heures de prière à {today?.location.city || 'Dakar'}, verset et hadith du jour, et fêtes islamiques de l’année scolaire.</p>
    </div>

    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {failed && !today && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Les informations du jour sont momentanément indisponibles.</p>}

    {today && <PrayerBand data={today} />}
    <AdhanToggle />
    {today && (today.verse || today.hadith) && <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {today.verse && <VerseCard verse={today.verse} />}
      {today.hadith && <HadithCard hadith={today.hadith} />}
    </section>}

    <section className="grid grid-cols-1 gap-4 xl:grid-cols-5 xl:items-start">
      <div className={`${card} xl:sticky xl:top-4 xl:col-span-3`}>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="font-semibold capitalize text-stone-900">Horaires de prière — {monthTitle(month)}</h2><p className="text-xs text-stone-500">Calculés pour {timetable?.location.city || 'Dakar'} (Ligue islamique mondiale, Asr malikite)</p></div>
          <div className="flex min-w-0 flex-wrap gap-2">
            <input type="month" aria-label="Mois" value={month} onChange={event => event.target.value && setMonth(event.target.value)} className="rounded-lg border border-stone-200 px-2 py-1.5 text-sm" />
            <button type="button" onClick={printTimetable} className="inline-flex items-center gap-1.5 rounded-lg border border-[#d9cba3] px-3 py-1.5 text-sm font-semibold text-[#30331f] hover:bg-[#fbf7ec]"><Printer className="h-4 w-4" />Imprimer</button>
          </div>
        </div>
        <div className="max-h-[460px] overflow-auto rounded-xl border border-stone-100">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="sticky top-0 bg-[#f7f3e8] text-xs text-stone-600"><tr><th className="px-3 py-2 text-left">Jour</th><th className="px-3 py-2 text-left">Hégire</th>{COLUMNS.map(([key, label]) => <th key={key} className="px-2 py-2 text-center">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-stone-100" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {(timetable?.days || []).map((day: any) => {
                const isToday = day.date === todayKey, friday = new Date(`${day.date}T12:00:00Z`).getUTCDay() === 5;
                return <tr key={day.date} className={isToday ? 'bg-[#fbf3dc] font-semibold' : friday ? 'bg-stone-50/70' : ''}>
                  <td className="whitespace-nowrap px-3 py-1.5 capitalize text-stone-800">{shortDate(day.date)}{friday && <span className="ml-1.5 rounded bg-[#efe3c4] px-1 text-[10px] font-semibold normal-case text-[#6b5b26]">Joumou‘a</span>}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs text-stone-500">{day.hijri.day} {day.hijri.monthName}</td>
                  {COLUMNS.map(([key]) => <td key={key} className={`px-2 py-1.5 text-center ${key === 'sunrise' ? 'text-stone-400' : 'text-stone-800'}`}>{prayerTime(day.times[key])}</td>)}
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className={`${card} xl:col-span-2`}>
        <h2 className="font-semibold text-stone-900">Fêtes islamiques {events?.academicYear ? `· ${events.academicYear.name}` : ''}</h2>
        <p className="mb-3 text-xs text-stone-500">Dates calculées (calendrier Umm al-Qura{events?.adjustment ? `, décalé de ${events.adjustment > 0 ? '+' : ''}${events.adjustment} j` : ''}). Au Sénégal, la date peut varier d’un jour selon l’observation de la lune : ajustez-la avant de l’ajouter.</p>
        {!upcoming.length ? <p className="py-6 text-center text-sm text-stone-400">Aucun événement sur l’année scolaire.</p> :
          <ul className="space-y-2">{upcoming.map((event: any) => {
            const id = event.key + event.date;
            return <li key={id} className={`rounded-xl border p-3 ${event.past ? 'border-stone-100 opacity-60' : 'border-[#ece3cb] bg-[#fcfaf4]'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="font-semibold text-stone-900">{event.name}</p><p className="text-xs text-stone-500"><span className="capitalize">{longDate(event.date)}</span> · {event.hijri.label}</p></div>
                <span className="shrink-0 text-right text-sm text-[#6b5b26]" dir="rtl" lang="ar">{event.nameAr}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {event.holiday && <span className="rounded-full bg-[#efe3c4] px-2 py-0.5 text-[11px] font-semibold text-[#6b5b26]">Habituellement chômé</span>}
                {event.savedHolidays.map((holiday: any) => <span key={holiday.id} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">Jour férié le {new Date(`${holiday.date}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC' })}
                  {canManage && <button type="button" disabled={busy === holiday.id} onClick={() => void removeHoliday(holiday)} aria-label={`Retirer le jour férié ${holiday.name}`} className="text-emerald-700 hover:text-rose-700"><CalendarX2 className="h-3.5 w-3.5" /></button>}</span>)}
                {canManage && !event.past && <span className="ml-auto inline-flex items-center gap-1.5">
                  <input type="date" aria-label={`Date retenue pour ${event.name}`} value={dates[id] || event.date} onChange={change => setDates(current => ({ ...current, [id]: change.target.value }))} className="rounded-lg border border-stone-200 px-2 py-1 text-xs" />
                  <button type="button" disabled={busy === event.key} onClick={() => void addHoliday(event)} className="inline-flex items-center gap-1 rounded-lg bg-[#30331f] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#3d4128] disabled:opacity-50"><CalendarPlus className="h-3.5 w-3.5" />Jour férié</button>
                </span>}
              </div>
            </li>;
          })}</ul>}
        {canManage && <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-[#f7f3e8] p-3 text-sm">
          <Settings2 className="h-4 w-4 text-[#6b5b26]" />
          <label htmlFor="hijri-adjustment" className="font-medium text-stone-700">Décalage du calendrier hégirien</label>
          <select id="hijri-adjustment" disabled={busy === 'adjustment'} value={events?.adjustment ?? 0} onChange={change => void changeAdjustment(Number(change.target.value))} className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-sm">
            {[-2, -1, 0, 1, 2].map(value => <option key={value} value={value}>{value > 0 ? `+${value}` : value} jour{Math.abs(value) > 1 ? 's' : ''}{value === 0 ? ' (Umm al-Qura)' : ''}</option>)}
          </select>
          <p className="w-full text-xs text-stone-500">À utiliser si la commission nationale annonce le début du mois un jour plus tôt ou plus tard que le calcul.</p>
        </div>}
      </div>
    </section>
  </div>;
}
