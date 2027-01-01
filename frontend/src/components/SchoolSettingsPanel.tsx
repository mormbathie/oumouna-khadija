import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Settings2 } from 'lucide-react';
import { schoolSettingsApi, type SchoolSettings } from '../services/api';

const RANKS = [{ value: 5, label: 'Du 1er au 5e' }, { value: 3, label: 'Du 1er au 3e' }, { value: 10, label: 'Du 1er au 10e' }, { value: 0, label: 'Tous les rangs' }];

/** Report card and parents' association rules chosen by the direction. */
export function SchoolSettingsPanel() {
  const [value, setValue] = useState<SchoolSettings | null>(null);
  const [defaults, setDefaults] = useState<SchoolSettings | null>(null);
  const [order, setOrder] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const load = (data: SchoolSettings & { defaults: SchoolSettings }) => {
    const { defaults: initial, ...settings } = data;
    setValue(settings); setDefaults(initial); setOrder(settings.arabicOrder.join('\n'));
  };
  useEffect(() => { schoolSettingsApi.get().then(load).catch(() => setError('Chargement impossible.')); }, []);

  const save = async () => {
    if (!value) return;
    setSaving(true); setError(''); setMessage('');
    try {
      load(await schoolSettingsApi.save({ rankShownUpTo: value.rankShownUpTo, apeBoardersOnly: value.apeBoardersOnly, arabicShowFrench: value.arabicShowFrench, arabicOrder: order.split('\n').map(line => line.trim()).filter(Boolean) }));
      setMessage('Réglages enregistrés : ils s’appliquent aux prochains bulletins affichés ou imprimés et à la cotisation APE.');
    } catch (e: any) { setError(e?.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setSaving(false); }
  };

  return <section className="rounded-2xl border border-stone-200 bg-white p-5" data-live-pause="">
    <h3 className="flex items-center gap-2 font-bold text-stone-900"><Settings2 className="h-5 w-5 text-blue-800" />Réglages des bulletins et de l’APE</h3>
    {!value ? <p className="mt-4 text-sm text-stone-500">{error || 'Chargement…'}</p> : <>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <label className="block rounded-xl border border-stone-200 p-4">
          <span className="text-sm font-semibold text-stone-800">Rang affiché sur les bulletins</span>
          <span className="mt-1 block text-xs text-stone-500">Au-delà, le rang est masqué sur le bulletin et dans l’espace parents. La direction voit toujours tous les rangs dans la liste des bulletins.</span>
          <select className="mt-3 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm" value={value.rankShownUpTo} onChange={e => setValue({ ...value, rankShownUpTo: Number(e.target.value) })}>
            {[...RANKS, ...(RANKS.some(rank => rank.value === value.rankShownUpTo) ? [] : [{ value: value.rankShownUpTo, label: `Du 1er au ${value.rankShownUpTo}e` }])].map(rank => <option key={rank.value} value={rank.value}>{rank.label}</option>)}
          </select>
        </label>
        <label className="block rounded-xl border border-stone-200 p-4">
          <span className="text-sm font-semibold text-stone-800">Ordre des matières d’arabe</span>
          <span className="mt-1 block text-xs text-stone-500">Une matière par ligne, de haut en bas sur le bulletin d’arabe. Plusieurs noms possibles séparés par « / ». Les matières non listées viennent ensuite.</span>
          <textarea dir="rtl" rows={6} className="mt-3 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm" value={order} onChange={e => setOrder(e.target.value)} />
          {defaults && <button type="button" className="mt-1 text-xs font-semibold text-blue-800" onClick={() => setOrder(defaults.arabicOrder.join('\n'))}>Ordre par défaut (القرآن، العقيدة، الحديث…)</button>}
          <span className="mt-3 flex items-start gap-2 border-t border-stone-100 pt-3 text-sm text-stone-800">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-800" checked={value.arabicShowFrench} onChange={e => setValue({ ...value, arabicShowFrench: e.target.checked })} />
            <span>Afficher aussi le nom français des matières<span className="block text-xs text-stone-500">À côté du nom arabe sur les bulletins d’arabe (ex. القرآن الكريم Coran). Nom modifiable dans chaque matière (Classes → Matières).</span></span>
          </span>
        </label>
        <div className="rounded-xl border border-stone-200 p-4">
          <p className="text-sm font-semibold text-stone-800">Qui cotise à l’APE</p>
          <span className="mt-1 block text-xs text-stone-500">Concerne les listes de cotisation, la répartition entre collecteurs et ce que voit chaque parent. Les cotisations déjà encaissées ne sont pas touchées.</span>
          {[{ on: true, label: 'Parents d’internes seulement' }, { on: false, label: 'Tous les parents' }].map(choice => <label key={String(choice.on)} className="mt-3 flex items-center gap-2 text-sm text-stone-800">
            <input type="radio" name="ape-boarders-only" checked={value.apeBoardersOnly === choice.on} onChange={() => setValue({ ...value, apeBoardersOnly: choice.on })} />{choice.label}
          </label>)}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button onClick={save} disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-blue-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving && <Loader2 className="h-4 w-4 animate-spin" />}Enregistrer les réglages</button>
        {message && <span className="inline-flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />{message}</span>}
        {error && <span className="text-sm text-rose-700">{error}</span>}
      </div>
    </>}
  </section>;
}
