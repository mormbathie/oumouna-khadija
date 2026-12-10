import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { monthlyBillingApi } from '../services/api';
import type { MonthlyBillingSettings } from '../services/api';

export const SKIP_REASONS: Record<string, string> = {
  ALREADY_EXISTS: 'déjà facturé(s) ce mois',
  NOT_ENROLLED_YET: 'inscrit(s) après ce mois',
  LEFT_BEFORE_OR_DURING_MONTH: 'parti(s) de l’école',
  LEGACY_MONTH_UNKNOWN: 'ancienne mensualité sans mois (à vérifier)',
  NO_MONTHLY_FEE: 'sans mensualité',
  FULL_YEAR_DISCOUNT: 'exonérés (réduction annuelle couvrant toute la mensualité)',
};
const longDate = (value: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
const monthName = (value: string) => { const [y, m] = value.split('-').map(Number); return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1))); };

/** End-of-month automatic tuition: status, next run, settings (administrator) and recent runs. */
export function MonthlyBillingPanel({ isAdmin, refreshKey = 0 }: { isAdmin: boolean; refreshKey?: number }) {
  const [data, setData] = useState<MonthlyBillingSettings | null>(null);
  const [day, setDay] = useState(30);
  const [dueDay, setDueDay] = useState(1);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = (value: MonthlyBillingSettings) => { setData(value); setDay(value.day); setDueDay(value.dueDay); };
  useEffect(() => { monthlyBillingApi.settings().then(apply).catch(e => setError(e.response?.data?.message || 'Réglages indisponibles.')); }, [refreshKey]);

  const save = async () => {
    setBusy(true); setError('');
    try { apply(await monthlyBillingApi.save({ day, dueDay })); setEditing(false); }
    catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };

  if (!data) return error ? <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</p> : null;
  const select = 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs';
  return <section className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-slate-700">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-1.5 font-bold text-slate-900"><CalendarClock className="h-4 w-4 text-emerald-700"/>Mensualités automatiques
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${data.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'}`}>{data.enabled ? 'Activées' : 'Désactivées'}</span></p>
      {isAdmin && !editing && <button type="button" onClick={() => setEditing(true)} className="font-semibold text-emerald-800 underline">Régler</button>}
    </div>
    {data.enabled
      ? <p>Le <b>{data.day >= 31 ? 'dernier jour' : data.day}</b> de chaque mois, l’application génère les mensualités du <b>mois suivant</b> pour toutes les classes (échéance le {data.dueDay === 1 ? '1er' : data.dueDay}).
          {data.next && <> Prochaine : <b>{longDate(data.next.date)}</b> → mensualités de <b>{data.next.label}</b>.</>}</p>
      : <p>La génération automatique est arrêtée{isAdmin ? ' (à réactiver dans Administration › Modules)' : ''}. Les mensualités se génèrent à la main ci-dessous.</p>}
    {editing && <div className="flex flex-wrap items-end gap-2 rounded-lg bg-white p-2">
      <label>Jour de génération<br/><select value={day} onChange={e => setDay(Number(e.target.value))} className={select}>{Array.from({ length: 12 }, (_, i) => 20 + i).map(value => <option key={value} value={value}>{value === 31 ? 'Dernier jour du mois' : `Le ${value}`}</option>)}</select></label>
      <label>Échéance (mois facturé)<br/><select value={dueDay} onChange={e => setDueDay(Number(e.target.value))} className={select}>{Array.from({ length: 28 }, (_, i) => i + 1).map(value => <option key={value} value={value}>{value === 1 ? 'Le 1er' : `Le ${value}`}</option>)}</select></label>
      <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50">{busy ? '…' : 'Enregistrer'}</button>
      <button type="button" onClick={() => { setEditing(false); setDay(data.day); setDueDay(data.dueDay); }} className="rounded-lg border px-3 py-1.5">Annuler</button>
      <p className="w-full text-[11px] text-slate-500">En février (et les mois de 30 jours), la génération se fait le dernier jour du mois. Si le serveur était arrêté ce jour-là, elle se fait dès son redémarrage avant la fin du mois.</p>
    </div>}
    {error && <p className="text-rose-700">{error}</p>}
    {data.runs.length > 0 && <details>
      <summary className="cursor-pointer font-semibold text-slate-600">Dernières générations toutes classes ({data.runs.length})</summary>
      <ul className="mt-1 space-y-0.5">{data.runs.slice(0, 8).map(run => <li key={run.id} className="flex flex-wrap justify-between gap-x-2">
        <span>{new Date(run.createdAt).toLocaleDateString('fr-FR')} · {monthName(run.billingMonth)} · {run.trigger === 'AUTO' ? 'automatique' : `manuelle (${run.actorName})`}</span>
        <span className={run.status === 'DONE' ? 'text-emerald-700' : run.status === 'FAILED' ? 'text-rose-700' : 'text-amber-700'}>{run.status === 'RUNNING' ? 'en cours…' : `${run.createdCount} facture(s)${run.error ? ` · ${run.error}` : ''}`}</span>
      </li>)}</ul>
    </details>}
  </section>;
}
