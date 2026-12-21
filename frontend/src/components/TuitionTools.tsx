import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarPlus, Repeat, UserCheck, X } from 'lucide-react';
import { financesApi } from '../services/api';
import { t, locale } from '../i18n';

// School-fee corrections of the pupil file: change of class during the year, missing monthly
// invoices (and the date the pupil came to school), pupils entered late in the application.

const money = (value: number) => `${new Intl.NumberFormat(locale()).format(Number(value) || 0)} F`;
const errorOf = (e: any) => { const m = e?.response?.data?.message || e?.message; return Array.isArray(m) ? m.join(' ') : m || t('An error occurred.'); };
const thisMonth = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);
const shortDate = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString(locale(), { timeZone: 'UTC' });
const monthName = (key: string) => new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00Z`));
const input = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50';

function Modal({ title, icon, onClose, children, wide = false }: { title: string; icon: React.ReactNode; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return <div className="fixed inset-0 z-[75] grid place-items-center bg-slate-900/60 p-3">
    <div role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[94vh] w-full ${wide ? 'max-w-3xl' : 'max-w-xl'} flex-col overflow-hidden rounded-2xl bg-white shadow-2xl`}>
      <div className="flex items-center justify-between border-b border-slate-100 p-4"><h3 className="flex items-center gap-2 font-bold text-slate-900">{icon}{title}</h3>
        <button type="button" onClick={onClose} aria-label={t('Close')} className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">{children}</div>
    </div>
  </div>;
}

/** Change of class during the year: new monthly price from a chosen month, with a preview first. */
export function ClassChangeModal({ student, classes, onClose, onDone }: { student: any; classes: any[]; onClose: () => void; onDone: () => void }) {
  const current = student.enrollments?.[0]?.classroom;
  const choices = classes.filter(c => c.id !== current?.id && (!current?.academicYearId || !c.academicYearId || c.academicYearId === current.academicYearId));
  const [classroomId, setClassroomId] = useState('');
  const [fromMonth, setFromMonth] = useState(thisMonth());
  const [adjustRegistration, setAdjustRegistration] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setPreview(null); }, [classroomId, fromMonth, adjustRegistration]);
  const showPreview = async () => {
    setBusy(true); setError('');
    try { setPreview(await financesApi.classChange(student.id, { classroomId, fromMonth, adjustRegistration, preview: true })); }
    catch (e) { setError(errorOf(e)); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!preview) return;
    setBusy(true); setError('');
    try { await financesApi.classChange(student.id, { classroomId, fromMonth, adjustRegistration, version: preview.version }); onDone(); }
    catch (e) { setError(errorOf(e)); setPreview(null); }
    finally { setBusy(false); }
  };
  return <Modal title={t('Changer de classe')} icon={<Repeat className="h-5 w-5 text-amber-700" />} onClose={onClose} wide>
    <p className="text-slate-600">{t('{0} est en {1}. Les mois d’avant et les mois déjà payés ne changent pas.', [`${student.firstName} ${student.lastName}`, current?.name || '—'])}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="font-medium text-slate-700">{t('Nouvelle classe')}<select value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}>
        <option value="">{t('Choisir…')}</option>{choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="font-medium text-slate-700">{t('Nouveau tarif à partir de')}<input type="month" value={fromMonth} onChange={e => setFromMonth(e.target.value)} className={input} /></label>
    </div>
    <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-3"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-amber-600" checked={adjustRegistration} onChange={e => setAdjustRegistration(e.target.checked)} />
      <span>{t('Ajuster l’inscription au tarif de la nouvelle classe')}<span className="block text-xs text-slate-500">{t('Le complément s’encaisse ensuite avec un reçu normal.')}</span></span></label>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}
    {preview && <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
      <p className="font-semibold text-amber-900">{preview.from.name} <ArrowRight className="inline h-4 w-4" /> {preview.to.name} · {t('à partir de {0}', [preview.fromLabel])} · {t('{0} par mois', [money(preview.monthlyAmount)])}</p>
      {preview.months.length === 0 ? <p className="text-slate-600">{t('Aucune mensualité à partir de ce mois : les prochaines seront générées au nouveau tarif.')}</p>
        : <table className="w-full text-left text-xs"><thead><tr className="text-slate-500"><th className="py-1">{t('Mois')}</th><th>{t('Ancien montant')}</th><th>{t('Nouveau montant')}</th><th>{t('Payé')}</th></tr></thead>
          <tbody>{preview.months.map((row: any) => <tr key={row.invoiceId} className="border-t border-amber-100"><td className="py-1.5 capitalize">{row.label}</td><td className="tabular-nums">{money(row.oldAmount)}</td>
            <td className="tabular-nums">{row.action === 'CHANGE' ? <b>{money(row.newAmount)}</b> : <span className="text-slate-500">{t('inchangé')} ({t(row.reason)})</span>}</td><td className="tabular-nums">{money(row.paidAmount)}</td></tr>)}</tbody></table>}
      {preview.registration && <p>{t('Inscription')} : {money(preview.registration.oldAmount)} → <b>{money(preview.registration.newAmount)}</b> ({preview.registration.difference >= 0 ? '+' : ''}{money(preview.registration.difference)}) · {t('déjà payé')} {money(preview.registration.paidAmount)}</p>}
      <p className="font-bold">{t('Différence totale')} : {preview.difference >= 0 ? '+' : ''}{money(preview.difference)}</p>
    </div>}
    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
      <button type="button" onClick={onClose} className={`${button} border border-slate-200`}>{t('Cancel')}</button>
      {!preview ? <button type="button" disabled={busy || !classroomId || !fromMonth} onClick={() => void showPreview()} className={`${button} bg-slate-900 text-white`}>{busy ? t('Chargement…') : t('Voir l’aperçu')}</button>
        : <button type="button" disabled={busy} onClick={() => void confirm()} className={`${button} bg-amber-600 text-white`}>{busy ? t('Enregistrement…') : t('Confirmer le changement de classe')}</button>}
    </div>
  </Modal>;
}

/** Past months and this month without a monthly invoice; the date the pupil came to school. */
export function MissingMonthsModal({ student, canGenerate, onClose, onDone }: { student: any; canGenerate: boolean; onClose: () => void; onDone: () => void }) {
  const [data, setData] = useState<any>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const apply = (result: any) => { setData(result); setChosen(new Set(result.months.filter((row: any) => row.status === 'MISSING').map((row: any) => row.billingMonth))); setDate(result.entryDate); };
  useEffect(() => { financesApi.missingMonths(student.id).then(apply).catch(e => setError(errorOf(e))); }, [student.id]);
  const missing = (data?.months || []).filter((row: any) => row.status === 'MISSING');
  const total = missing.filter((row: any) => chosen.has(row.billingMonth)).reduce((sum: number, row: any) => sum + row.amount, 0);
  const flip = (key: string) => setChosen(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const generate = async () => {
    setBusy(true); setError(''); setMessage('');
    try { const result = await financesApi.generateMissing(student.id, [...chosen]); apply(result); setMessage(t('{0} mensualité(s) créée(s) : {1}.', [result.created.length, money(result.total)])); onDone(); }
    catch (e) { setError(errorOf(e)); }
    finally { setBusy(false); }
  };
  const saveDate = async () => {
    setBusy(true); setError(''); setMessage('');
    try { apply(await financesApi.setEntryDate(student.id, { date, reason })); setEditing(false); setReason(''); setMessage(t('Date d’entrée corrigée.')); }
    catch (e) { setError(errorOf(e)); }
    finally { setBusy(false); }
  };
  return <Modal title={t('Mensualités manquantes')} icon={<CalendarPlus className="h-5 w-5 text-amber-700" />} onClose={onClose}>
    {!data ? <p className="text-slate-500">{error || t('Chargement…')}</p> : <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
        <span>{t(student.gender === 'FEMALE' ? 'Entrée à l’école le {0}' : 'Entré à l’école le {0}', [shortDate(data.entryDate)])} · {data.classroom}</span>
        {canGenerate && !editing && <button type="button" onClick={() => setEditing(true)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">{t('Corriger')}</button>}
      </div>
      {editing && <div className="space-y-2 rounded-lg border border-amber-200 p-3">
        <label className="block font-medium text-slate-700">{t('Date d’entrée à l’école')}<input type="date" min={data.year.start} max={today() < data.year.end ? today() : data.year.end} value={date} onChange={e => setDate(e.target.value)} className={input} /></label>
        <label className="block font-medium text-slate-700">{t('Motif (obligatoire)')}<input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} className={input} /></label>
        <p className="text-xs text-slate-500">{t('Une date plus ancienne ouvre les mois d’avant.')}</p>
        <div className="flex justify-end gap-2"><button type="button" onClick={() => { setEditing(false); setDate(data.entryDate); }} className={`${button} border border-slate-200`}>{t('Cancel')}</button>
          <button type="button" disabled={busy || reason.trim().length < 3 || !date} onClick={() => void saveDate()} className={`${button} bg-slate-900 text-white`}>{t('Save')}</button></div>
      </div>}
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">{data.months.map((row: any) => <li key={row.billingMonth} className="flex items-center justify-between gap-3 px-3 py-2">
        {row.status === 'MISSING' ? <label className="flex items-center gap-2 capitalize"><input type="checkbox" disabled={!canGenerate} className="h-4 w-4 accent-amber-600" checked={chosen.has(row.billingMonth)} onChange={() => flip(row.billingMonth)} />{row.label}</label>
          : <span className="capitalize text-slate-500">{row.label}</span>}
        {row.status === 'MISSING' ? <b className="tabular-nums">{money(row.amount)}</b> : <span className="text-right text-xs text-slate-500">{t(row.reasonLabel)}</span>}
      </li>)}</ul>
      {!missing.length && <p className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{t('Aucune mensualité manquante.')}</p>}
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{message}</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}
      {canGenerate ? missing.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><span>{t('Total')} : <b>{money(total)}</b></span>
        <button type="button" disabled={busy || !chosen.size} onClick={() => void generate()} className={`${button} bg-amber-600 text-white`}>{busy ? t('Enregistrement…') : t('Générer')}</button></div>
        : <p className="text-xs text-slate-500">{t('Seuls l’administrateur et le directeur peuvent générer ces mensualités.')}</p>}
    </>}
  </Modal>;
}

const firstOfLastMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); };

/** Pupils present before being saved in the application: entry date corrected, monthly invoices created. */
export function LateEntriesModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [since, setSince] = useState(firstOfLastMonth());
  const [reason, setReason] = useState('');
  const [list, setList] = useState<any>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let live = true; setPreview(null); setError('');
    financesApi.lateEntries(since).then(result => { if (live) { setList(result); setChosen(current => new Set([...current].filter(id => result.students.some((row: any) => row.id === id)))); } })
      .catch(e => { if (live) { setList({ students: [] }); setError(errorOf(e)); } });
    return () => { live = false; };
  }, [since]);
  const rows: any[] = list?.students || [];
  const allChosen = rows.length > 0 && rows.every(row => chosen.has(row.id));
  const flip = (id: string) => { setPreview(null); setChosen(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; }); };
  const payload = useMemo(() => ({ since, reason, studentIds: [...chosen] }), [since, reason, chosen]);
  const run = async (dry: boolean) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await financesApi.fixLateEntries({ ...payload, preview: dry });
      if (dry) setPreview(result);
      else { setMessage(t('{0} mensualité(s) créée(s) pour {1} élève(s) : {2}.', [result.count, result.students.length, money(result.total)])); setPreview(null); setChosen(new Set()); setList(await financesApi.lateEntries(since)); onDone(); }
    } catch (e) { setError(errorOf(e)); }
    finally { setBusy(false); }
  };
  return <Modal title={t('Élèves saisis en retard')} icon={<UserCheck className="h-5 w-5 text-amber-700" />} onClose={onClose} wide>
    <p className="text-slate-600">{t('Élèves de l’année dont l’entrée est enregistrée après le premier mois. La correction ramène leur entrée à la date choisie et crée les mensualités manquantes jusqu’au mois en cours.')}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="font-medium text-slate-700">{t('Présent à l’école depuis le')}<input type="date" max={today()} value={since} onChange={e => setSince(e.target.value)} className={input} /></label>
      <label className="font-medium text-slate-700">{t('Motif (obligatoire)')}<input value={reason} onChange={e => { setReason(e.target.value); setPreview(null); }} maxLength={500} className={input} /></label>
    </div>
    {!list ? <p className="text-slate-500">{t('Chargement…')}</p> : rows.length === 0 ? <p className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{t('Aucun élève enregistré après cette date.')}</p> : <>
      <label className="flex items-center gap-2 text-xs font-semibold text-slate-600"><input type="checkbox" className="h-4 w-4 accent-amber-600" checked={allChosen} onChange={() => { setPreview(null); setChosen(allChosen ? new Set() : new Set(rows.map(row => row.id))); }} />{t('Tout cocher')} ({rows.length})</label>
      <div className="overflow-x-auto rounded-lg border border-slate-200"><table className="min-w-full text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="p-2"></th><th className="p-2">{t('Élève')}</th><th className="p-2">{t('Matricule')}</th><th className="p-2">{t('Class')}</th><th className="p-2">{t('Entrée enregistrée')}</th><th className="p-2">{t('Mensualités facturées')}</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} className="border-t border-slate-100"><td className="p-2"><input type="checkbox" aria-label={row.name} className="h-4 w-4 accent-amber-600" checked={chosen.has(row.id)} onChange={() => flip(row.id)} /></td>
          <td className="p-2 font-medium">{row.name}</td><td className="p-2 font-mono">{row.matricule}</td><td className="p-2">{row.classroom}</td><td className="p-2">{shortDate(row.entryDate)}</td>
          <td className="p-2">{row.billedMonths.length ? row.billedMonths.map(monthName).join(', ') : '—'}</td></tr>)}</tbody></table></div>
    </>}
    {preview && <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
      <p className="font-semibold text-amber-900">{t('Aperçu : rien n’est encore enregistré.')}</p>
      {preview.students.map((row: any) => <p key={row.id}><b>{row.name}</b> : {row.months.length ? row.months.map((m: any) => `${m.label} ${money(m.amount)}`).join(', ') : t('aucune mensualité à créer')}</p>)}
      <p className="font-bold">{t('Total')} : {money(preview.total)}</p>
    </div>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{message}</p>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
      <button type="button" onClick={onClose} className={`${button} border border-slate-200`}>{t('Close')}</button>
      {!preview ? <button type="button" disabled={busy || !chosen.size || reason.trim().length < 3} onClick={() => void run(true)} className={`${button} bg-slate-900 text-white`}>{busy ? t('Chargement…') : t('Voir l’aperçu')}</button>
        : <button type="button" disabled={busy} onClick={() => void run(false)} className={`${button} bg-amber-600 text-white`}>{busy ? t('Enregistrement…') : t('Corriger et créer les mensualités')}</button>}
    </div>
  </Modal>;
}
