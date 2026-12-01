import { useEffect, useMemo, useState } from 'react';
import { BadgeDollarSign, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { feeGridApi } from '../services/api';
import type { FeeLine } from '../services/api';
import { programs } from '../config/school';
import { FEE_KIND_LABELS, OPTION_LABELS, includedTotal, loadFeeGrid } from '../config/feeGrid';
import { latinDigits } from '../utils/latinNumericInputs';

const money = (value: number) => `${Number(value || 0).toLocaleString('fr-FR')} F CFA`;
const numeric = (value: string) => Math.max(0, Math.round(Number(latinDigits(value).replace(/[^0-9]/g, '')) || 0));
const input = 'w-full rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-sm';
const KINDS: FeeLine['kind'][] = ['REGISTRATION', 'RENEWAL', 'MONTHLY'];
const kindHints: Record<FeeLine['kind'], string> = {
  REGISTRATION: 'Payé une fois à la première inscription.',
  RENEWAL: 'Payé une fois par les élèves qui se réinscrivent.',
  MONTHLY: 'Facturé chaque mois. Les options sont cochées élève par élève à l’inscription.',
};

/** Administrator page: the school's price list per programme, laid out like the information sheets. */
export function FeeSettingsPage() {
  const [program, setProgram] = useState(programs[0].id);
  const [all, setAll] = useState<FeeLine[]>([]);
  const [lines, setLines] = useState<FeeLine[]>([]);
  const [saved, setSaved] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const pick = (source: FeeLine[], id: string) => {
    const rows = source.filter(line => line.program === id).map(({ kind, label, amount, mode, gender, optionKey }) => ({ kind, label, amount, mode, gender: gender || null, optionKey: optionKey || null }));
    setLines(rows); setSaved(JSON.stringify(rows));
  };
  useEffect(() => {
    feeGridApi.list().then(data => { setAll(data.lines); pick(data.lines, program); })
      .catch(e => setError(e.response?.data?.message || 'Impossible de charger la grille.')).finally(() => setLoading(false));
  }, []);
  const dirty = JSON.stringify(lines) !== saved;
  const switchProgram = (id: string) => {
    if (dirty && !window.confirm('Des modifications ne sont pas enregistrées. Changer de programme quand même ?')) return;
    setProgram(id); pick(all, id); setMessage(''); setError('');
  };
  const update = (index: number, patch: Partial<FeeLine>) => setLines(current => current.map((line, i) => i === index ? { ...line, ...patch } : line));
  const remove = (index: number) => setLines(current => current.filter((_, i) => i !== index));
  const add = (kind: FeeLine['kind']) => setLines(current => [...current, { kind, label: '', amount: 0, mode: 'INCLUDED', gender: null, optionKey: null }]);

  const totals = useMemo(() => ({
    registration: includedTotal(lines.filter(l => l.kind === 'REGISTRATION'), 'MALE'),
    renewal: includedTotal(lines.filter(l => l.kind === 'RENEWAL'), 'MALE'),
    monthlyBoys: includedTotal(lines.filter(l => l.kind === 'MONTHLY'), 'MALE'),
    monthlyGirls: includedTotal(lines.filter(l => l.kind === 'MONTHLY'), 'FEMALE'),
  }), [lines]);

  const save = async () => {
    if (!window.confirm('Enregistrer cette grille ? Elle s’appliquera aux prochaines factures (les factures déjà créées ne changent pas).')) return;
    setSaving(true); setError(''); setMessage('');
    try {
      const data = await feeGridApi.save(program, lines);
      setAll(data.lines); pick(data.lines, program); void loadFeeGrid(true);
      setMessage('Grille enregistrée. Elle s’applique aux prochaines inscriptions et mensualités.');
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="flex min-h-48 items-center justify-center text-stone-500"><RefreshCw className="mr-2 h-5 w-5 animate-spin"/>Chargement de la grille…</div>;
  return <div className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><h2 className="flex items-center gap-2 text-xl font-bold text-stone-900"><BadgeDollarSign className="h-6 w-6 text-amber-700"/>Grille tarifaire</h2>
        <p className="mt-1 max-w-3xl text-sm text-stone-500">Les tarifs de chaque programme, ligne par ligne, comme sur la fiche de renseignements. <b>Inclus</b> : toujours facturé. <b>Option</b> : facturé seulement si la case est cochée pour l’élève.</p></div>
      <button type="button" disabled={!dirty || saving} onClick={() => void save()} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-700 px-5 font-bold text-white shadow disabled:opacity-50"><Save className="h-4 w-4"/>{saving ? 'Enregistrement…' : 'Enregistrer la grille'}</button>
    </header>
    <nav className="flex gap-1 overflow-x-auto rounded-xl border border-stone-200 bg-white p-1 shadow-sm">{programs.map(item => <button key={item.id} type="button" onClick={() => switchProgram(item.id)}
      className={`shrink-0 rounded-lg px-4 py-2 text-sm font-semibold ${program === item.id ? 'bg-[#30331f] text-white' : 'text-stone-600 hover:bg-stone-100'}`}>{item.label}</button>)}</nav>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{([['Total inscription', totals.registration], ['Total réinscription', totals.renewal], ['Mensualité garçons', totals.monthlyBoys], ['Mensualité filles', totals.monthlyGirls]] as [string, number][]).map(([label, value]) => <div key={label} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{label}</p><p className="mt-1 text-xl font-bold text-stone-900">{money(value)}</p></div>)}</section>
    <p className="-mt-2 text-xs text-stone-500">Totaux des lignes « Inclus », sans les options. Les options cochées s’ajoutent à la mensualité de l’élève.</p>

    {KINDS.map(kind => { const rows = lines.map((line, index) => ({ line, index })).filter(({ line }) => line.kind === kind); return <section key={kind} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-bold text-stone-900">{FEE_KIND_LABELS[kind]}</h3><p className="text-xs text-stone-500">{kindHints[kind]}</p></div>
      <div className="space-y-2">{rows.map(({ line, index }) => <div key={index} className="grid gap-2 rounded-xl border border-stone-100 p-2 sm:grid-cols-[minmax(0,2fr)_130px_120px_120px_minmax(0,1.3fr)_auto] sm:items-center sm:border-0 sm:p-0">
        <input aria-label="Libellé" value={line.label} onChange={e => update(index, { label: e.target.value })} placeholder="Libellé (ex. Uniforme)" maxLength={80} className={input}/>
        <input aria-label="Montant" inputMode="numeric" value={line.amount} onChange={e => update(index, { amount: numeric(e.target.value) })} className={`${input} tabular-nums`}/>
        <select aria-label="Type" value={line.mode} disabled={kind !== 'MONTHLY'} onChange={e => update(index, { mode: e.target.value as FeeLine['mode'], optionKey: e.target.value === 'OPTIONAL' ? line.optionKey || 'transport' : line.optionKey })} className={input}><option value="INCLUDED">Inclus</option><option value="OPTIONAL">Option</option></select>
        <select aria-label="Pour" value={line.gender || ''} onChange={e => update(index, { gender: e.target.value || null })} className={input}><option value="">Tous</option><option value="MALE">Garçons</option><option value="FEMALE">Filles</option></select>
        {kind === 'MONTHLY' ? <select aria-label="Case liée" value={line.optionKey || ''} onChange={e => update(index, { optionKey: e.target.value || null })} className={input}><option value="">{line.mode === 'OPTIONAL' ? 'Choisir la case…' : 'Aucune case liée'}</option>{Object.entries(OPTION_LABELS).map(([key, label]) => <option key={key} value={key}>Case « {label} »</option>)}</select> : <span className="hidden sm:block"/>}
        <button type="button" onClick={() => remove(index)} aria-label="Supprimer la ligne" className="justify-self-end rounded-lg p-2 text-stone-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4"/></button>
      </div>)}</div>
      <button type="button" onClick={() => add(kind)} className="mt-3 inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50"><Plus className="h-3.5 w-3.5"/>Ajouter une ligne</button>
    </section>; })}
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><b>Important :</b> les factures déjà créées et les paiements encaissés ne changent pas. La grille s’applique aux prochaines inscriptions et aux prochaines mensualités générées. Le transport en aller seul ou retour seul est facturé à moitié prix.</div>
  </div>;
}
