import { useEffect, useMemo, useState } from 'react';
import { useLiveReload } from '../live/LiveContext';
import { ArrowDownCircle, ArrowUpCircle, Ban, Download, FolderCog, Pencil, Plus, Trash2, Wallet, X } from 'lucide-react';
import { cashbookApi } from '../services/api';
import type { CashCategory, CashEntry, CashField, CashQuery } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { latinDigits } from '../utils/latinNumericInputs';

const money = (value: number) => `${Number(value || 0).toLocaleString('fr-FR')} F`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const frDate = (value: string) => new Date(value).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
const input = 'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const TYPE_LABELS: Record<CashField['type'], string> = { text: 'Texte', number: 'Nombre', date: 'Date', select: 'Liste de choix' };
const METHODS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK: 'Virement / banque', CHECK: 'Chèque', OTHER: 'Autre' };

function periodOf(preset: string) {
  const [y, m] = today().split('-').map(Number);
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  if (preset === 'previous') return { from: iso(new Date(Date.UTC(y, m - 2, 1))), to: iso(new Date(Date.UTC(y, m - 1, 0))) };
  if (preset === 'year') { const start = m >= 9 ? y : y - 1; return { from: `${start}-09-01`, to: `${start + 1}-08-31` }; }
  if (preset === 'all') return { from: '', to: '' };
  return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
}

/** Expenses and any other money in or out, with categories whose form fields explain each entry. */
export function CashbookPage() {
  const { hasRole } = useAuth();
  const manager = hasRole(['ADMIN', 'DIRECTEUR']);
  const [categories, setCategories] = useState<CashCategory[]>([]);
  const [preset, setPreset] = useState('month');
  const [filters, setFilters] = useState<CashQuery>({ ...periodOf('month'), direction: '', categoryId: '', search: '', includeCancelled: 'false' });
  const [data, setData] = useState<Awaited<ReturnType<typeof cashbookApi.entries>> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [entryFor, setEntryFor] = useState<'IN' | 'OUT' | null>(null);
  const [editing, setEditing] = useState<CashEntry | null>(null);
  const [showCategories, setShowCategories] = useState(false);
  const [exporting, setExporting] = useState(false);

  const loadCategories = () => cashbookApi.categories().then(setCategories).catch(e => setError(e.response?.data?.message || 'Chargement impossible.'));
  const load = () => {
    setLoading(true); setError('');
    const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) as CashQuery;
    return cashbookApi.entries(params).then(setData).catch(e => setError(e.response?.data?.message || 'Chargement impossible.')).finally(() => setLoading(false));
  };
  useEffect(() => { void loadCategories(); }, []);
  useLiveReload(() => load());
  useEffect(() => { const timer = setTimeout(() => void load(), filters.search ? 300 : 0); return () => clearTimeout(timer); }, [filters]);

  const choosePreset = (value: string) => { setPreset(value); if (value !== 'custom') setFilters(current => ({ ...current, ...periodOf(value) })); };
  const cancel = async (entry: CashEntry) => {
    const reason = window.prompt(`Annuler l’opération ${entry.number} (${money(entry.amount)}) ?\nElle restera visible mais ne comptera plus dans les totaux.\n\nMotif :`);
    if (!reason?.trim()) return;
    try { await cashbookApi.cancelEntry(entry.id, reason.trim()); await load(); }
    catch (e: any) { alert(e.response?.data?.message || 'Annulation impossible.'); }
  };
  const exportExcel = async () => {
    setExporting(true);
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([key, value]) => value && key !== 'includeCancelled')) as CashQuery;
      const url = URL.createObjectURL(await cashbookApi.export(params));
      const link = document.createElement('a');
      link.href = url; link.download = `depenses-et-mouvements${filters.from ? `-${filters.from}` : ''}${filters.to ? `-au-${filters.to}` : ''}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('Export Excel impossible.'); }
    finally { setExporting(false); }
  };

  const maxCategory = Math.max(1, ...(data?.byCategory || []).map(row => row.total));
  return <div className="mx-auto max-w-6xl space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-stone-900"><Wallet className="h-6 w-6 text-lime-700"/>Dépenses et autres mouvements</h2>
        <p className="mt-1 max-w-3xl text-sm text-stone-500">Tout l’argent qui sort (salaires, achats, factures…) ou qui entre en dehors des paiements des familles (dons, ventes…). Chaque catégorie a ses propres champs pour expliquer l’opération.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setEntryFor('OUT')} className={`${button} bg-rose-700 text-white hover:bg-rose-800`}><ArrowUpCircle className="h-4 w-4"/>Nouvelle dépense</button>
        <button type="button" onClick={() => setEntryFor('IN')} className={`${button} bg-emerald-700 text-white hover:bg-emerald-800`}><ArrowDownCircle className="h-4 w-4"/>Nouvelle entrée</button>
        {manager && <button type="button" onClick={() => setShowCategories(true)} className={`${button} border border-stone-200 bg-white text-stone-700 hover:bg-stone-50`}><FolderCog className="h-4 w-4"/>Catégories et champs</button>}
      </div>
    </header>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap gap-1">{([['month', 'Ce mois'], ['previous', 'Mois précédent'], ['year', 'Année scolaire'], ['all', 'Tout'], ['custom', 'Période…']] as [string, string][]).map(([value, label]) =>
        <button key={value} type="button" onClick={() => choosePreset(value)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${preset === value ? 'bg-[#30331f] text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}>{label}</button>)}</div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {preset === 'custom' && <>
          <label className="text-xs font-medium text-stone-600">Du<input type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} className={`${input} mt-1`}/></label>
          <label className="text-xs font-medium text-stone-600">Au<input type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} className={`${input} mt-1`}/></label>
        </>}
        <label className="text-xs font-medium text-stone-600">Type<select value={filters.direction} onChange={e => setFilters({ ...filters, direction: e.target.value, categoryId: '' })} className={`${input} mt-1`}><option value="">Dépenses et entrées</option><option value="OUT">Dépenses</option><option value="IN">Entrées</option></select></label>
        <label className="text-xs font-medium text-stone-600">Catégorie<select value={filters.categoryId} onChange={e => setFilters({ ...filters, categoryId: e.target.value })} className={`${input} mt-1`}><option value="">Toutes</option>{categories.filter(c => !filters.direction || c.direction === filters.direction).map(c => <option key={c.id} value={c.id}>{c.name}{c.archived ? ' (archivée)' : ''}</option>)}</select></label>
        <label className="text-xs font-medium text-stone-600">Recherche<input value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })} placeholder="Libellé, n°, saisi par…" className={`${input} mt-1`}/></label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-stone-600"><input type="checkbox" checked={filters.includeCancelled === 'true'} onChange={e => setFilters({ ...filters, includeCancelled: e.target.checked ? 'true' : 'false' })}/>Afficher les opérations annulées</label>
        <button type="button" disabled={exporting || !data?.entries.length} onClick={() => void exportExcel()} className={`${button} border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}><Download className="h-4 w-4"/>{exporting ? 'Préparation…' : 'Télécharger Excel'}</button>
      </div>
    </section>

    {data && <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {([['Entrées', data.totals.income, 'text-emerald-700'], ['Dépenses', data.totals.expense, 'text-rose-700'], ['Solde', data.totals.net, data.totals.net < 0 ? 'text-rose-700' : 'text-stone-900']] as [string, number, string][]).map(([label, value, color]) =>
        <div key={label} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{label}</p><p className={`mt-1 text-xl font-bold tabular-nums ${color}`}>{money(value)}</p></div>)}
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Opérations</p><p className="mt-1 text-xl font-bold text-stone-900">{data.totals.count}</p></div>
    </section>}

    {data && data.byCategory.length > 0 && <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <h3 className="mb-3 text-sm font-bold text-stone-900">Par catégorie</h3>
      <div className="space-y-2">{data.byCategory.map(row => <div key={row.categoryId} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm sm:grid-cols-[14rem_1fr_auto]">
        <span className="truncate text-stone-700" title={row.name}>{row.name} <span className="text-xs text-stone-400">({row.count})</span></span>
        <span className="h-2.5 overflow-hidden rounded-full bg-stone-100"><span className={`block h-full rounded-full ${row.direction === 'IN' ? 'bg-emerald-500' : 'bg-rose-400'}`} style={{ width: `${Math.max(2, (row.total / maxCategory) * 100)}%` }}/></span>
        <span className={`font-semibold tabular-nums ${row.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'}`}>{row.direction === 'IN' ? '+' : '−'}{money(row.total)}</span>
      </div>)}</div>
    </section>}

    <section className="rounded-2xl border border-stone-200 bg-white shadow-sm">
      {loading && !data ? <p className="p-6 text-center text-sm text-stone-500">Chargement…</p>
        : !data?.entries.length ? <p className="p-8 text-center text-sm text-stone-500">Aucune opération sur cette période.</p>
        : <ul className="divide-y divide-stone-100">{data.entries.map(entry => <li key={entry.id} className={`flex flex-wrap items-start gap-3 p-4 ${entry.cancelledAt ? 'bg-stone-50 opacity-70' : ''}`}>
          <span className={`mt-0.5 rounded-full p-1.5 ${entry.direction === 'IN' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{entry.direction === 'IN' ? <ArrowDownCircle className="h-4 w-4"/> : <ArrowUpCircle className="h-4 w-4"/>}</span>
          <div className="min-w-0 flex-1">
            <p className={`font-semibold text-stone-900 ${entry.cancelledAt ? 'line-through' : ''}`}>{entry.label}</p>
            <p className="text-xs text-stone-500">{frDate(entry.date)} · {entry.category.name} · {METHODS[entry.paymentMethod] || entry.paymentMethod} · {entry.number} · saisi par {entry.createdByName}</p>
            {entry.details.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{entry.details.map(detail => <span key={detail.key} className="rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-700"><span className="text-stone-500">{detail.label} :</span> {detail.value}</span>)}</div>}
            {entry.editedAt && <p className="mt-1 text-xs text-amber-700">Modifiée{entry.editCount && entry.editCount > 1 ? ` ${entry.editCount} fois` : ''}, la dernière fois le {new Date(entry.editedAt).toLocaleDateString('fr-FR')} par {entry.editedByName}</p>}
            {entry.cancelledAt && <p className="mt-1 text-xs font-semibold text-rose-700">Annulée le {new Date(entry.cancelledAt).toLocaleDateString('fr-FR')} par {entry.cancelledByName} — {entry.cancellationReason}</p>}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span className={`text-base font-bold tabular-nums ${entry.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'} ${entry.cancelledAt ? 'line-through' : ''}`}>{entry.direction === 'IN' ? '+' : '−'}{money(entry.amount)}</span>
            {manager && !entry.cancelledAt && <button type="button" onClick={() => setEditing(entry)} title="Modifier cette opération" aria-label="Modifier cette opération" className="rounded-lg p-1.5 text-stone-400 hover:bg-amber-50 hover:text-amber-700"><Pencil className="h-4 w-4"/></button>}
            {manager && !entry.cancelledAt && <button type="button" onClick={() => void cancel(entry)} title="Annuler cette opération" aria-label="Annuler cette opération" className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"><Ban className="h-4 w-4"/></button>}
          </div>
        </li>)}</ul>}
    </section>

    {entryFor && <EntryModal direction={entryFor} categories={categories.filter(c => c.direction === entryFor && !c.archived)} onClose={() => setEntryFor(null)} onSaved={() => { setEntryFor(null); void load(); void loadCategories(); }}/>}
    {editing && <EntryModal direction={editing.direction} entry={editing} categories={categories.filter(c => c.direction === editing.direction && (!c.archived || c.id === editing.categoryId))} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }}/>}
    {showCategories && <CategoriesModal categories={categories} onClose={() => setShowCategories(false)} onChanged={() => void loadCategories()}/>}
  </div>;
}

function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4" role="dialog" aria-modal="true">
    <div className={`max-h-[92vh] w-full overflow-y-auto rounded-2xl bg-white shadow-2xl ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-100 bg-white px-5 py-4"><h3 className="font-bold text-stone-900">{title}</h3><button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"><X className="h-5 w-5"/></button></div>
      <div className="p-5">{children}</div>
    </div>
  </div>;
}

// Pots of the monthly report (« Bilan du mois »); none = the default pot.
const FUNDS: [string, string][] = [['MENSUALITES', 'Mensualités'], ['INSCRIPTIONS', 'Inscriptions'], ['CANTINE', 'Cantine'], ['UNIFORMES', 'Uniformes'], ['TRANSPORT', 'Transport'], ['AUTRES', 'Autres']];

/** New entry, or correction of an existing one (`entry`): the number stays, the old values go to the history. */
function EntryModal({ direction, categories, entry, onClose, onSaved }: { direction: 'IN' | 'OUT'; categories: CashCategory[]; entry?: CashEntry; onClose: () => void; onSaved: () => void }) {
  const [categoryId, setCategoryId] = useState(entry?.categoryId || categories[0]?.id || '');
  const [amount, setAmount] = useState(entry ? String(entry.amount) : '');
  const [date, setDate] = useState(entry ? entry.date.slice(0, 10) : today());
  const [label, setLabel] = useState(entry?.label || '');
  const [paymentMethod, setPaymentMethod] = useState(entry?.paymentMethod || 'CASH');
  const [fundKey, setFundKey] = useState(entry?.fundKey || '');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((entry?.details || []).map(detail => [detail.key, detail.value])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const category = categories.find(c => c.id === categoryId);
  const amountValue = Number(latinDigits(amount).replace(/[^0-9]/g, '')) || 0;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if (entry) await cashbookApi.updateEntry(entry.id, { categoryId, amount: amountValue, date, label, paymentMethod, values, fundKey: fundKey || null });
      else await cashbookApi.createEntry({ categoryId, amount: amountValue, date, label, paymentMethod, values, fundKey: fundKey || null });
      onSaved();
    }
    catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  const field = (item: CashField) => {
    const common = { id: `f-${item.key}`, required: item.required, value: values[item.key] || '', className: `${input} mt-1`, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues({ ...values, [item.key]: e.target.value }) };
    if (item.type === 'select') return <select {...common}><option value="">—</option>{item.options.map(option => <option key={option} value={option}>{option}</option>)}</select>;
    return <input {...common} type={item.type === 'date' ? 'date' : 'text'} inputMode={item.type === 'number' ? 'decimal' : undefined} maxLength={300}/>;
  };

  return <Modal title={entry ? `Modifier ${entry.number}` : direction === 'IN' ? 'Nouvelle entrée d’argent' : 'Nouvelle dépense'} onClose={onClose}>
    {entry && <p className="mb-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">La modification est enregistrée à votre nom ; les anciennes valeurs restent dans l’historique.</p>}
    {!categories.length ? <p className="text-sm text-stone-600">Aucune catégorie active de ce type. Un administrateur ou le directeur peut en créer dans « Catégories et champs ».</p>
      : <form onSubmit={submit} className="space-y-3 text-sm">
        <label className="block font-medium text-stone-700">Catégorie *<select required value={categoryId} onChange={e => { setCategoryId(e.target.value); setValues({}); }} className={`${input} mt-1`}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block font-medium text-stone-700">Montant (F CFA) *<input required inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" className={`${input} mt-1 tabular-nums`}/>{amountValue > 0 && <span className="text-xs text-stone-500">{money(amountValue)}</span>}</label>
          <label className="block font-medium text-stone-700">Date *<input required type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} className={`${input} mt-1`}/></label>
        </div>
        <label className="block font-medium text-stone-700">Libellé<input value={label} onChange={e => setLabel(e.target.value)} maxLength={200} placeholder={category?.name || 'Description courte'} className={`${input} mt-1`}/></label>
        <label className="block font-medium text-stone-700">Mode de paiement<select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className={`${input} mt-1`}>{Object.entries(METHODS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
        <label className="block font-medium text-stone-700">Caisse du bilan mensuel<select value={fundKey} onChange={e => setFundKey(e.target.value)} className={`${input} mt-1`}><option value="">{direction === 'IN' ? 'Par défaut (celle de la catégorie, sinon Autres)' : 'Par défaut (celle de la catégorie, sinon Mensualités)'}</option>{FUNDS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
        {category && category.fields.length > 0 && <fieldset className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Précisions — {category.name}</legend>
          {category.fields.map(item => <label key={item.key} htmlFor={`f-${item.key}`} className="block font-medium text-stone-700">{item.label}{item.required ? ' *' : ''}{field(item)}</label>)}
        </fieldset>}
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
          <button type="button" onClick={onClose} className={`${button} border border-stone-200`}>Annuler</button>
          <button type="submit" disabled={busy || amountValue <= 0} className={`${button} text-white ${direction === 'IN' ? 'bg-emerald-700' : 'bg-rose-700'}`}>{busy ? 'Enregistrement…' : entry ? 'Enregistrer la modification' : 'Enregistrer'}</button>
        </div>
      </form>}
  </Modal>;
}

type DraftField = CashField & { optionsText?: string };
const toDraft = (fields: CashField[]): DraftField[] => fields.map(field => ({ ...field, optionsText: field.options.join(', ') }));
const fromDraft = (fields: DraftField[]) => fields.map(({ optionsText, ...field }) => ({ ...field, options: field.type === 'select' ? String(optionsText || '').split(',').map(option => option.trim()).filter(Boolean) : [] }));

function CategoriesModal({ categories, onClose, onChanged }: { categories: CashCategory[]; onClose: () => void; onChanged: () => void }) {
  const [editing, setEditing] = useState<{ id?: string; name: string; direction: 'IN' | 'OUT'; fields: DraftField[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const groups = useMemo(() => (['OUT', 'IN'] as const).map(direction => ({ direction, rows: categories.filter(c => c.direction === direction) })), [categories]);

  const save = async () => {
    if (!editing) return;
    setBusy(true); setError('');
    try {
      const payload = { name: editing.name, fields: fromDraft(editing.fields) as CashField[] };
      if (editing.id) await cashbookApi.updateCategory(editing.id, payload); else await cashbookApi.createCategory({ ...payload, direction: editing.direction });
      setEditing(null); onChanged();
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  const toggleArchive = async (category: CashCategory) => {
    try { await cashbookApi.updateCategory(category.id, { archived: !category.archived }); onChanged(); }
    catch (e: any) { setError(e.response?.data?.message || 'Modification impossible.'); }
  };
  const updateField = (index: number, patch: Partial<DraftField>) => editing && setEditing({ ...editing, fields: editing.fields.map((field, i) => i === index ? { ...field, ...patch } : field) });

  return <Modal title="Catégories et champs de formulaire" onClose={onClose} wide>
    {error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
    {editing ? <div className="space-y-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <label className="font-medium text-stone-700">Nom de la catégorie *<input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} maxLength={60} className={`${input} mt-1`} placeholder="Ex. Salaires et primes"/></label>
        <label className="font-medium text-stone-700">Type<select disabled={!!editing.id} value={editing.direction} onChange={e => setEditing({ ...editing, direction: e.target.value as 'IN' | 'OUT' })} className={`${input} mt-1`}><option value="OUT">Dépense</option><option value="IN">Entrée</option></select></label>
      </div>
      <div>
        <p className="font-medium text-stone-700">Champs du formulaire</p>
        <p className="mb-2 text-xs text-stone-500">Ce qu’on demande à chaque saisie dans cette catégorie pour expliquer l’opération (ex. « Employé », « N° de facture »). Modifier un champ ne change pas les opérations déjà enregistrées.</p>
        <div className="space-y-2">{editing.fields.map((field, index) => <div key={field.key || index} className="grid gap-2 rounded-xl border border-stone-200 p-2 sm:grid-cols-[minmax(0,1.4fr)_9rem_auto_auto] sm:items-center">
          <input value={field.label} onChange={e => updateField(index, { label: e.target.value })} maxLength={60} placeholder="Nom du champ" className={input}/>
          <select value={field.type} onChange={e => updateField(index, { type: e.target.value as CashField['type'] })} className={input}>{Object.entries(TYPE_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
          <label className="flex items-center gap-1.5 text-xs text-stone-600"><input type="checkbox" checked={field.required} onChange={e => updateField(index, { required: e.target.checked })}/>Obligatoire</label>
          <button type="button" onClick={() => setEditing({ ...editing, fields: editing.fields.filter((_, i) => i !== index) })} aria-label="Supprimer le champ" className="justify-self-end rounded-lg p-2 text-stone-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4"/></button>
          {field.type === 'select' && <input value={field.optionsText || ''} onChange={e => updateField(index, { optionsText: e.target.value })} placeholder="Choix séparés par des virgules : Caisse, Banque, Directrice" className={`${input} sm:col-span-4`}/>}
        </div>)}</div>
        {editing.fields.length < 15 && <button type="button" onClick={() => setEditing({ ...editing, fields: [...editing.fields, { key: '', label: '', type: 'text', required: false, options: [], optionsText: '' }] })} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50"><Plus className="h-3.5 w-3.5"/>Ajouter un champ</button>}
      </div>
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
        <button type="button" onClick={() => { setEditing(null); setError(''); }} className={`${button} border border-stone-200`}>Retour</button>
        <button type="button" disabled={busy || !editing.name.trim()} onClick={() => void save()} className={`${button} bg-[#30331f] text-white`}>{busy ? 'Enregistrement…' : 'Enregistrer la catégorie'}</button>
      </div>
    </div> : <div className="space-y-5">
      {groups.map(group => <section key={group.direction}>
        <div className="mb-2 flex items-center justify-between"><h4 className="text-sm font-bold text-stone-900">{group.direction === 'OUT' ? 'Dépenses' : 'Entrées'}</h4>
          <button type="button" onClick={() => setEditing({ name: '', direction: group.direction, fields: [] })} className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-50"><Plus className="h-3.5 w-3.5"/>Nouvelle catégorie</button></div>
        <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">{group.rows.map(category => <li key={category.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 text-sm ${category.archived ? 'bg-stone-50 text-stone-400' : ''}`}>
          <div className="min-w-0 flex-1"><p className="font-semibold">{category.name}{category.archived && ' (archivée)'}</p>
            <p className="text-xs text-stone-500">{category.fields.length ? category.fields.map(field => field.label + (field.required ? ' *' : '')).join(' · ') : 'Aucun champ'} · {category.entryCount} opération(s)</p></div>
          <button type="button" onClick={() => setEditing({ id: category.id, name: category.name, direction: category.direction, fields: toDraft(category.fields) })} className="rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-50">Modifier</button>
          <button type="button" onClick={() => void toggleArchive(category)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-stone-500 hover:bg-stone-100">{category.archived ? 'Réactiver' : 'Archiver'}</button>
        </li>)}</ul>
      </section>)}
      <p className="text-xs text-stone-500">Une catégorie archivée n’apparaît plus dans les nouvelles saisies ; ses opérations restent dans l’historique.</p>
    </div>}
  </Modal>;
}
