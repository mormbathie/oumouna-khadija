import { DoorBadgeSettings } from '../components/DoorBadgeSettings';
import { useLiveReload } from '../live/LiveContext';
import { t, locale, statusLabel } from "../i18n/index";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQrScanner } from '../utils/useQrScanner';
import { ScannerControls } from '../components/ScannerControls';
import { staffAttendanceApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { GROUPS, WorkScheduleEditor, hour } from '../components/WorkSchedules';

const clock = (value?: string | null) => value ? new Date(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dakar' }) : '—';
/** One session of a staff member's day: arrival → departure, or what is missing. */
function SessionCell({ session, arrival, departure, late }: { session?: any; arrival?: string | null; departure?: string | null; late?: number }) {
  if (!session) return <span className="text-stone-300">—</span>;
  return <span className="block whitespace-nowrap">
    <span className="block text-[11px] text-stone-400">{session.label} · {hour(session.start)}–{hour(session.end)}</span>
    {arrival || departure ? <span className="tabular-nums">{clock(arrival)} → {clock(departure)}</span> : <span className="text-stone-400">Non pointé</span>}
    {late ? <span className="ml-1 text-xs font-semibold text-amber-700">+{late} min</span> : null}
  </span>;
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const errorMessage = (error: any) => error.response?.data?.message || error.message || t("An error occurred.");

export const StaffAttendancePage = () => {
  const { user } = useAuth();
  const isManager = Boolean(user?.roles?.some((role) => ['ADMIN', 'DIRECTEUR'].includes(role)));
  const [date, setDate] = useState(today());
  const [roster, setRoster] = useState<any>(null);
  const [calendar, setCalendar] = useState<any>(null);
  const [punchAction, setPunchAction] = useState<'arrival'|'departure'>('arrival');
  const [code, setCode] = useState('');
  const [cameraActive, setCameraActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const busyRef = useRef(false);
  const lastScanRef = useRef({ code: '', at: 0 });

  const load = useCallback(async () => {
    try { setRoster(await staffAttendanceApi.list(date)); setCalendar(await staffAttendanceApi.getCalendar()); }
    catch (err) { setError(errorMessage(err)); }
  }, [date]);
  useEffect(() => { void load(); }, [load]);
  useLiveReload(() => load(), ['staff-attendance']);

  const scan = useCallback(async (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    const now = Date.now();
    const previous = lastScanRef.current;
    // Every camera frame refreshes the sighting: a held QR code is one scan.
    lastScanRef.current = { code: value, at: now };
    if (busyRef.current || (previous.code === value && now - previous.at < 5000)) return;
    busyRef.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await staffAttendanceApi.scan(value, punchAction);
      const event = result.event === 'arrival' ? t("Arrival recorded") : result.event === 'departure' ? t("Departure recorded") : result.event === 'already-arrived' ? t("Arrivée déjà enregistrée") : t("Attendance already complete");
      const sessionLate = result.session?.index ? result.attendance.secondMinutesLate : (result.attendance.minutesLate || 0) - (result.attendance.secondMinutesLate || 0);
      setMessage(`${result.teacher.firstName} ${result.teacher.lastName} · ${event}${result.session ? ` (${result.session.label.toLowerCase()})` : ''}${result.event === 'arrival' && sessionLate > 0 ? t(" · {0} min late", [sessionLate]) : ''}`);
      setCode('');
      await load();
    } catch (err) { setError(errorMessage(err)); }
    finally { busyRef.current = false; setBusy(false); }
  }, [load, punchAction]);

  const scanner = useQrScanner(videoRef, cameraActive, (text) => { void scan(text); }, () => { setCameraActive(false); setError(t("Camera unavailable. You can enter the code manually.")); });

  const finalize = async () => {
    if (!window.confirm(t("Mark teachers without a check-in absent on {0} ?", [date]))) return;
    try { const result = await staffAttendanceApi.finalize(date); setMessage(t("{0} absence records created.", [result.absencesRecorded])); await load(); }
    catch (err) { setError(errorMessage(err)); }
  };

  const saveCalendar = async () => {
    try {
      await staffAttendanceApi.updateCalendar({ ...calendar.settings, restDays: String(calendar.settings.restDays).split(',').filter(Boolean).map(Number) });
      setMessage(t("Calendar saved.")); await load();
    } catch (err) { setError(errorMessage(err)); }
  };

  const setSchedule = async (teacher: any, group: string) => {
    try { const result = await staffAttendanceApi.setStaffSchedule(teacher.id, group || null); setMessage(`${teacher.firstName} ${teacher.lastName} : horaire ${result.groupLabel}.`); await load(); }
    catch (err) { setError(errorMessage(err)); }
  };

  const addHoliday = async () => {
    try { await staffAttendanceApi.addHoliday(holidayDate, holidayName); setHolidayDate(''); setHolidayName(''); setMessage(t("Holiday saved.")); await load(); }
    catch (err) { setError(errorMessage(err)); }
  };

  return <div className="mx-auto max-w-6xl space-y-5">
    <div><h2 className="text-2xl font-bold">{t("Teacher Attendance")}</h2><p className="text-sm text-slate-600">{t("Scan each teacher’s personal QR code on arrival and departure.")}</p></div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{message}</p>}
    {isManager && <DoorBadgeSettings />}
    <label className="block rounded-xl border bg-white p-3">{t('Action du contrôleur')}<select value={punchAction} onChange={e=>setPunchAction(e.target.value as 'arrival'|'departure')} className="ml-3 rounded-lg border p-2"><option value="arrival">{t('Arrivée')}</option><option value="departure">{t('Départ')}</option></select></label>
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-3 flex justify-between gap-3"><h3 className="font-bold">{t("Scanner")}</h3><button onClick={() => setCameraActive(!cameraActive)} className="text-sm text-amber-700">{cameraActive ? t("Stop") : t("Start")} {t("the camera")}</button></div>
        <div className="overflow-hidden rounded-xl bg-slate-950"><video ref={videoRef} muted playsInline className={`h-[min(42dvh,360px)] min-h-52 w-full object-contain ${cameraActive ? 'block' : 'hidden'}`} />{!cameraActive && <div className="grid min-h-52 place-items-center text-slate-400">{t("Camera off")}</div>}</div>{cameraActive && <ScannerControls scanner={scanner} />}
        <form onSubmit={(event) => { event.preventDefault(); void scan(code); }} className="mt-3 flex flex-wrap gap-2"><input value={code} onChange={(event) => setCode(event.target.value)} placeholder={t("Teacher code")} className="min-w-0 flex-1 rounded-lg border p-3" /><button disabled={busy} className="rounded-lg bg-amber-700 px-4 py-3 font-semibold text-white">{t("Save")}</button></form>
      </section>
      <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold">{t("Today’s attendance")}</h3><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="rounded-lg border p-2" /></div>
        {roster?.holiday && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm">{t("Holiday:")}{roster.holiday.name}</p>}
        {roster?.isRestDay && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm">{t("Rest day")}</p>}
        <div className="mt-3 max-h-[28rem] overflow-auto"><table className="min-w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">{t("Teacher")}</th><th className="p-2">Matin / journée</th><th className="p-2">Après-midi / soir</th><th className="p-2">{t("Status")}</th></tr></thead><tbody>{roster?.teachers?.map((teacher: any) => {
          const a = teacher.attendance, sessions = teacher.sessions || [];
          return <tr key={teacher.id} className="border-b align-top"><td className="p-2"><span className="font-medium">{teacher.firstName} {teacher.lastName}</span>{teacher.staffRole === 'OUSTAZ' && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Oustaz</span>}
            {isManager ? <select aria-label={`Horaire de ${teacher.firstName} ${teacher.lastName}`} value={teacher.workSchedule || ''} onChange={e => void setSchedule(teacher, e.target.value)} className="mt-1 block max-w-full rounded-md border border-stone-200 px-1.5 py-1 text-xs text-stone-600">
              <option value="">Horaire auto · {teacher.groupLabel}</option>{GROUPS.map(group => <option key={group.key} value={group.key}>Horaire {group.label}</option>)}</select>
              : <span className="mt-0.5 block text-xs text-stone-500">Horaire {teacher.groupLabel}</span>}
            {!sessions.length && <span className="mt-0.5 block text-xs text-stone-400">Pas de séance ce jour</span>}</td>
            <td className="p-2"><SessionCell session={sessions[0]} arrival={a?.checkInAt} departure={a?.checkOutAt} late={a ? Math.max(0, (a.minutesLate || 0) - (a.secondMinutesLate || 0)) : 0}/></td>
            <td className="p-2"><SessionCell session={sessions[1]} arrival={a?.secondInAt} departure={a?.secondOutAt} late={a?.secondMinutesLate}/></td>
            <td className="p-2">{a?.status ? statusLabel(a.status) : sessions.length ? t("Not checked in") : '—'}</td></tr>;
        })}</tbody></table></div>
        {isManager && !roster?.isRestDay && !roster?.holiday && <button onClick={finalize} className="mt-4 rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700">{t("Finalize absences")}</button>}
      </section>
    </div>
    {isManager && calendar && <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5"><h3 className="font-bold">{t("Work calendar")}</h3><h4 className="mt-3 font-semibold">Horaires du personnel</h4><div className="mt-2"><WorkScheduleEditor key={JSON.stringify(calendar.schedules)} schedules={calendar.schedules} onSaved={text => { setMessage(text); void load(); }}/></div>
      <h4 className="mt-6 font-semibold">Rapports et fuseau horaire</h4><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-sm">{t("Rest days (0=Sunday, 6=Saturday)")}<input value={calendar.settings.restDays} onChange={(event) => setCalendar({ ...calendar, settings: { ...calendar.settings, restDays: event.target.value } })} className="mt-1 w-full rounded-lg border p-2" /></label><label className="text-sm">{t("Time zone")}<input value={calendar.settings.timeZone} onChange={(event) => setCalendar({ ...calendar, settings: { ...calendar.settings, timeZone: event.target.value } })} className="mt-1 w-full rounded-lg border p-2" /></label></div><button onClick={saveCalendar} className="mt-3 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white">{t("Save calendar")}</button>
      <h4 className="mt-6 font-semibold">{t("Holidays and closures")}</h4><div className="mt-2 flex flex-wrap gap-2"><input type="date" value={holidayDate} onChange={(e) => setHolidayDate(e.target.value)} className="rounded-lg border p-2" /><input value={holidayName} onChange={(e) => setHolidayName(e.target.value)} placeholder={t("Holiday name")} className="min-w-0 flex-1 rounded-lg border p-2" /><button onClick={addHoliday} className="rounded-lg bg-amber-700 px-4 py-2 text-white">{t("Add")}</button></div><ul className="mt-3 space-y-1 text-sm">{calendar.holidays.map((holiday: any) => <li key={holiday.id} className="flex justify-between gap-3 border-b py-2"><span>{holiday.date.slice(0, 10)} · {holiday.name}</span><button onClick={() => { void staffAttendanceApi.removeHoliday(holiday.id).then(load).catch((err) => setError(errorMessage(err))); }} className="text-rose-700">{t("Delete")}</button></li>)}</ul>
    </section>}
  </div>;
};
