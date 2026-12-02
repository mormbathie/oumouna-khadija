import { useEffect, useMemo, useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Ban, Download, HandHeart, MessageCircle, Pencil, Printer, Receipt, Search, Users, Wallet, X } from 'lucide-react';
import { apeApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { escapeHtml, printSchoolDocument } from '../utils/schoolDocuments';
import { latinDigits } from '../utils/latinNumericInputs';

const money = (value: number) => `${Number(value || 0).toLocaleString('fr-FR')} F`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const frDate = (value: string) => new Date(value).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
const digits = (value: string) => Number(latinDigits(value).replace(/[^0-9]/g, '')) || 0;
const input = 'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const METHODS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK: 'Virement / banque', CHECK: 'Chèque', OTHER: 'Autre' };
const STATUS: Record<string, { label: string; className: string }> = {
  PAID: { label: 'À jour', className: 'bg-emerald-50 text-emerald-700' },
  PARTIAL: { label: 'Partiel', className: 'bg-amber-50 text-amber-800' },
  UNPAID: { label: 'Non payé', className: 'bg-rose-50 text-rose-700' },
};
const whatsapp = (phone: string, text: string) => {
  let number = String(phone || '').replace(/[^0-9]/g, '');
  if (number.length === 9) number = `221${number}`;
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : '';
};

function printReceipt(receipt: any, family: any, year: string) {
  printSchoolDocument('Reçu de cotisation — Association des parents d’élèves', `
    <section><table>
      <tr><th>Reçu n°</th><td>${escapeHtml(receipt.number)}</td></tr>
      <tr><th>Famille</th><td>${escapeHtml(receipt.parentName)}</td></tr>
      <tr><th>Enfant(s)</th><td>${escapeHtml((family?.children || []).map((c: any) => `${c.name} (${c.classroom})`).join(', '))}</td></tr>
      <tr><th>Date</th><td>${escapeHtml(frDate(receipt.paidOn))}</td></tr>
      <tr><th>Mode de paiement</th><td>${escapeHtml(METHODS[receipt.paymentMethod] || receipt.paymentMethod)}</td></tr>
      <tr class="total"><th>Montant reçu</th><td>${escapeHtml(money(receipt.amount))} CFA</td></tr>
      ${receipt.note ? `<tr><th>Note</th><td>${escapeHtml(receipt.note)}</td></tr>` : ''}
    </table></section>
    <p class="muted">Cotisation de l’association des parents d’élèves — année ${escapeHtml(year)}. Cette somme est gérée par l’APE, séparément des frais de scolarité.</p>
    <div class="signatures"><span>Le parent</span><span>Pour l’APE : ${escapeHtml(receipt.actorName)}</span></div>`, year);
}

/** Parents' association: families and their yearly contribution, plus the association's own cash. */
export function ApePage() {
  const { hasRole } = useAuth();
  const canWrite = hasRole(['ASSOCIATION_PARENTS', 'ADMIN']);
  const [yearId, setYearId] = useState('');
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<'families' | 'cash'>('families');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [paying, setPaying] = useState<any>(null);
  const [entryFor, setEntryFor] = useState<'IN' | 'OUT' | null>(null);
  const [editingAmount, setEditingAmount] = useState(false);
  const [amountText, setAmountText] = useState('');
  const [exporting, setExporting] = useState(false);

  const load = (id = yearId) => apeApi.summary(id || undefined).then(result => { setData(result); setYearId(result.year.id); }).catch(e => setError(e.response?.data?.message || 'Chargement impossible.'));
  useEffect(() => { void load(); }, []);

  const families = useMemo(() => (data?.families || []).filter((family: any) => (!filter || family.status === filter)
    && (!search.trim() || `${family.name} ${family.phone} ${family.children.map((c: any) => c.name).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()))), [data, filter, search]);
  const familyById = useMemo(() => new Map((data?.families || []).map((family: any) => [family.parentId, family])), [data]);
  const movements = useMemo(() => !data ? [] : [
    ...data.contributions.map((row: any) => ({ id: row.id, kind: 'contribution', date: row.paidOn, number: row.number, label: `Cotisation — ${row.parentName}`, direction: 'IN', amount: row.amount, method: row.paymentMethod, actor: row.actorName, cancelledAt: row.cancelledAt, cancellationReason: row.cancellationReason, raw: row })),
    ...data.entries.map((row: any) => ({ id: row.id, kind: 'entry', date: row.date, number: row.number, label: row.label + (row.note ? ` — ${row.note}` : ''), direction: row.direction, amount: row.amount, method: row.paymentMethod, actor: row.actorName, cancelledAt: row.cancelledAt, cancellationReason: row.cancellationReason, raw: row })),
  ].sort((a, b) => b.date.localeCompare(a.date)), [data]);

  const saveAmount = async () => {
    try { setData(await apeApi.setAmount(yearId, digits(amountText))); setEditingAmount(false); }
    catch (e: any) { alert(e.response?.data?.message || 'Enregistrement impossible.'); }
  };
  const cancel = async (row: any) => {
    const reason = window.prompt(`Annuler ${row.number} (${money(row.amount)}) ?\nL’opération restera visible mais ne comptera plus.\n\nMotif :`);
    if (!reason?.trim()) return;
    try { if (row.kind === 'contribution') await apeApi.cancelContribution(row.id, reason.trim()); else await apeApi.cancelEntry(row.id, reason.trim()); await load(); }
    catch (e: any) { alert(e.response?.data?.message || 'Annulation impossible.'); }
  };
  const exportExcel = async () => {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await apeApi.export(yearId));
      const link = document.createElement('a'); link.href = url; link.download = `ape-${data.year.name}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('Export Excel impossible.'); }
    finally { setExporting(false); }
  };

  if (!data) return <p className="p-8 text-center text-sm text-stone-500">{error || 'Chargement…'}</p>;
  const t = data.totals;
  return <div className="mx-auto max-w-6xl space-y-5">
    <section className="rounded-2xl bg-gradient-to-br from-[#3b2f55] via-[#4a3b6b] to-[#6b5b26] p-5 text-white shadow-lg sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-violet-200">Association des parents d’élèves</p>
          <h2 className="mt-1 flex items-center gap-2 text-xl font-bold sm:text-2xl"><HandHeart className="h-6 w-6"/>Cotisations et caisse de l’APE</h2>
          <p className="mt-1 max-w-2xl text-sm text-white/80">Une cotisation par famille et par année. Cet argent appartient à l’association : il est séparé des finances de l’école.</p></div>
        <select aria-label="Année scolaire" value={yearId} onChange={e => void load(e.target.value)} className="rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm text-white">{data.years.map((year: any) => <option key={year.id} value={year.id} className="text-stone-900">{year.name}{year.isCurrent ? ' (en cours)' : ''}</option>)}</select>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-lg bg-white/10 px-3 py-1.5">Cotisation {data.year.name} : <b>{data.amount ? money(data.amount) : 'non fixée'}</b> par famille</span>
        {canWrite && !editingAmount && <button type="button" onClick={() => { setAmountText(String(data.amount || '')); setEditingAmount(true); }} className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 font-semibold hover:bg-white/25"><Pencil className="h-3.5 w-3.5"/>Modifier</button>}
        {editingAmount && <span className="flex items-center gap-2"><input autoFocus inputMode="numeric" value={amountText} onChange={e => setAmountText(e.target.value)} className="w-32 rounded-lg px-2 py-1.5 text-stone-900" placeholder="Montant"/><button type="button" onClick={() => void saveAmount()} className="rounded-lg bg-white px-3 py-1.5 font-semibold text-violet-900">Enregistrer</button><button type="button" onClick={() => setEditingAmount(false)} aria-label="Annuler"><X className="h-4 w-4"/></button></span>}
      </div>
    </section>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Familles" value={String(t.families)} hint={`${t.paid} à jour · ${t.partial} partiel · ${t.unpaid} non payé`}/>
      <Stat label="Cotisations encaissées" value={money(t.collected)} hint={t.expected ? `sur ${money(t.expected)} attendus (${Math.round((t.collected / t.expected) * 100)} %)` : 'montant de cotisation à fixer'}/>
      <Stat label="Dépenses de l’APE" value={money(t.expenses)} hint={t.otherIncome ? `autres entrées : ${money(t.otherIncome)}` : ''}/>
      <Stat label="Solde de la caisse" value={money(t.balance)} strong={t.balance < 0 ? 'text-rose-700' : 'text-emerald-700'}/>
    </section>

    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav className="flex gap-1 rounded-xl border border-stone-200 bg-white p-1 shadow-sm">
        {([['families', 'Familles', Users], ['cash', 'Caisse de l’APE', Wallet]] as const).map(([id, label, Icon]) => <button key={id} type="button" onClick={() => setTab(id)} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${tab === id ? 'bg-[#3b2f55] text-white' : 'text-stone-600 hover:bg-stone-100'}`}><Icon className="h-4 w-4"/>{label}</button>)}
      </nav>
      <button type="button" disabled={exporting} onClick={() => void exportExcel()} className={`${button} border border-emerald-200 bg-emerald-50 text-emerald-800`}><Download className="h-4 w-4"/>{exporting ? 'Préparation…' : 'Excel'}</button>
    </div>

    {tab === 'families' && <section className="rounded-2xl border border-stone-200 bg-white shadow-sm">
      <div className="flex flex-wrap gap-2 border-b border-stone-100 p-3">
        <label className="relative min-w-48 flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-stone-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Parent, enfant, téléphone…" className={`${input} pl-8`}/></label>
        <select aria-label="Statut" value={filter} onChange={e => setFilter(e.target.value)} className={`${input} w-auto`}><option value="">Toutes les familles</option><option value="UNPAID">Non payé</option><option value="PARTIAL">Partiel</option><option value="PAID">À jour</option></select>
      </div>
      {!families.length ? <p className="p-8 text-center text-sm text-stone-500">Aucune famille.</p> : <ul className="divide-y divide-stone-100">{families.map((family: any) => {
        const status = STATUS[family.status];
        const reminder = family.status !== 'PAID' && data.amount ? whatsapp(family.phone, `Bonjour ${family.name}, l’association des parents d’élèves de l’Institut Oumouna Khadija vous rappelle la cotisation ${data.year.name} : ${money(family.remaining)} restant à payer. Merci pour votre soutien.`) : '';
        return <li key={family.parentId} className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-stone-900">{family.name} <span className="text-xs font-normal text-stone-500">· {family.phone}</span></p>
            <p className="text-xs text-stone-500">{family.children.map((c: any) => `${c.name} (${c.classroom})`).join(' · ')}</p>
            {family.contributions.filter((row: any) => !row.cancelledAt).length > 0 && <div className="mt-1 flex flex-wrap gap-1">{family.contributions.filter((row: any) => !row.cancelledAt).map((row: any) =>
              <button key={row.id} type="button" onClick={() => printReceipt(row, family, data.year.name)} className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-200"><Printer className="h-3 w-3"/>{money(row.amount)} le {frDate(row.paidOn)}</button>)}</div>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${status.className}`}>{status.label}{family.status !== 'PAID' && data.amount ? ` · reste ${money(family.remaining)}` : ''}</span>
            {reminder && <a href={reminder} target="_blank" rel="noreferrer" title="Rappel WhatsApp" className="rounded-lg border border-green-200 p-2 text-green-700 hover:bg-green-50"><MessageCircle className="h-4 w-4"/></a>}
            {canWrite && family.status !== 'PAID' && <button type="button" onClick={() => setPaying(family)} className={`${button} bg-[#3b2f55] text-white`}><Receipt className="h-4 w-4"/>Encaisser</button>}
          </div>
        </li>;
      })}</ul>}
    </section>}

    {tab === 'cash' && <section className="space-y-3">
      {canWrite && <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setEntryFor('OUT')} className={`${button} bg-rose-700 text-white`}><ArrowUpCircle className="h-4 w-4"/>Dépense de l’APE</button>
        <button type="button" onClick={() => setEntryFor('IN')} className={`${button} bg-emerald-700 text-white`}><ArrowDownCircle className="h-4 w-4"/>Autre entrée (don, vente…)</button>
      </div>}
      <div className="rounded-2xl border border-stone-200 bg-white shadow-sm">{!movements.length ? <p className="p-8 text-center text-sm text-stone-500">Aucun mouvement cette année.</p>
        : <ul className="divide-y divide-stone-100">{movements.map(row => <li key={row.id} className={`flex flex-wrap items-center gap-3 p-4 ${row.cancelledAt ? 'bg-stone-50 opacity-70' : ''}`}>
          <span className={`rounded-full p-1.5 ${row.direction === 'IN' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{row.direction === 'IN' ? <ArrowDownCircle className="h-4 w-4"/> : <ArrowUpCircle className="h-4 w-4"/>}</span>
          <div className="min-w-0 flex-1"><p className={`font-semibold text-stone-900 ${row.cancelledAt ? 'line-through' : ''}`}>{row.label}</p>
            <p className="text-xs text-stone-500">{frDate(row.date)} · {METHODS[row.method] || row.method} · {row.number} · {row.actor}</p>
            {row.cancelledAt && <p className="text-xs font-semibold text-rose-700">Annulé — {row.cancellationReason}</p>}</div>
          <span className={`font-bold tabular-nums ${row.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'} ${row.cancelledAt ? 'line-through' : ''}`}>{row.direction === 'IN' ? '+' : '−'}{money(row.amount)}</span>
          {row.kind === 'contribution' && !row.cancelledAt && <button type="button" title="Réimprimer le reçu" onClick={() => printReceipt(row.raw, familyById.get(row.raw.parentId), data.year.name)} className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100"><Printer className="h-4 w-4"/></button>}
          {canWrite && !row.cancelledAt && <button type="button" title="Annuler" aria-label="Annuler" onClick={() => void cancel(row)} className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"><Ban className="h-4 w-4"/></button>}
        </li>)}</ul>}</div>
    </section>}

    {paying && <PayModal family={paying} amountDue={data.amount} yearId={yearId} yearName={data.year.name} onClose={() => setPaying(null)} onDone={() => { setPaying(null); void load(); }}/>}
    {entryFor && <EntryModal direction={entryFor} onClose={() => setEntryFor(null)} onDone={() => { setEntryFor(null); void load(); }}/>}
  </div>;
}

function Stat({ label, value, hint, strong = 'text-stone-900' }: { label: string; value: string; hint?: string; strong?: string }) {
  return <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{label}</p><p className={`mt-1 text-xl font-bold tabular-nums ${strong}`}>{value}</p>{hint && <p className="mt-0.5 text-xs text-stone-500">{hint}</p>}</div>;
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4" role="dialog" aria-modal="true">
    <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4"><h3 className="font-bold text-stone-900">{title}</h3><button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"><X className="h-5 w-5"/></button></div>
      <div className="p-5">{children}</div>
    </div>
  </div>;
}

function PayModal({ family, amountDue, yearId, yearName, onClose, onDone }: { family: any; amountDue: number; yearId: string; yearName: string; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(family.remaining || amountDue || ''));
  const [paidOn, setPaidOn] = useState(today());
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const receipt = await apeApi.contribute({ parentId: family.parentId, academicYearId: yearId, amount: digits(amount), paidOn, paymentMethod, note: note || undefined });
      if (window.confirm(`Cotisation enregistrée (${receipt.number}). Imprimer le reçu ?`)) printReceipt(receipt, family, yearName);
      onDone();
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  return <Dialog title={`Cotisation — ${family.name}`} onClose={onClose}>
    <form onSubmit={submit} className="space-y-3 text-sm">
      <p className="rounded-lg bg-stone-50 p-2 text-xs text-stone-600">Enfants : {family.children.map((c: any) => c.name).join(', ')}<br/>{amountDue ? <>Déjà payé : {money(family.paid)} · reste : <b>{money(family.remaining)}</b></> : 'Aucun montant de cotisation fixé pour cette année.'}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="font-medium text-stone-700">Montant (F CFA)<input required inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} className={`${input} mt-1`}/></label>
        <label className="font-medium text-stone-700">Date<input required type="date" max={today()} value={paidOn} onChange={e => setPaidOn(e.target.value)} className={`${input} mt-1`}/></label>
      </div>
      <label className="block font-medium text-stone-700">Mode de paiement<select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className={`${input} mt-1`}>{Object.entries(METHODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="block font-medium text-stone-700">Note<input value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={`${input} mt-1`} placeholder="Facultatif"/></label>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-3"><button type="button" onClick={onClose} className={`${button} border border-stone-200`}>Annuler</button><button type="submit" disabled={busy || digits(amount) <= 0} className={`${button} bg-[#3b2f55] text-white`}>{busy ? 'Enregistrement…' : 'Encaisser'}</button></div>
    </form>
  </Dialog>;
}

function EntryModal({ direction, onClose, onDone }: { direction: 'IN' | 'OUT'; onClose: () => void; onDone: () => void }) {
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await apeApi.createEntry({ direction, label, amount: digits(amount), date, paymentMethod, note: note || undefined }); onDone(); }
    catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  return <Dialog title={direction === 'OUT' ? 'Dépense de l’APE' : 'Autre entrée de l’APE'} onClose={onClose}>
    <form onSubmit={submit} className="space-y-3 text-sm">
      <label className="block font-medium text-stone-700">Libellé *<input required value={label} onChange={e => setLabel(e.target.value)} maxLength={200} className={`${input} mt-1`} placeholder={direction === 'OUT' ? 'Ex. Cadeaux de fin d’année' : 'Ex. Don d’un parent'}/></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="font-medium text-stone-700">Montant (F CFA) *<input required inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} className={`${input} mt-1`}/></label>
        <label className="font-medium text-stone-700">Date *<input required type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} className={`${input} mt-1`}/></label>
      </div>
      <label className="block font-medium text-stone-700">Mode de paiement<select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className={`${input} mt-1`}>{Object.entries(METHODS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
      <label className="block font-medium text-stone-700">Précisions<input value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={`${input} mt-1`} placeholder="Fournisseur, bénéficiaire, n° de facture…"/></label>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-3"><button type="button" onClick={onClose} className={`${button} border border-stone-200`}>Annuler</button><button type="submit" disabled={busy || digits(amount) <= 0} className={`${button} text-white ${direction === 'OUT' ? 'bg-rose-700' : 'bg-emerald-700'}`}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></div>
    </form>
  </Dialog>;
}
