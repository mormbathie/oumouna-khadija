import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownCircle, ArrowUpCircle, Ban, Download, Eye, HandHeart, MessageCircle, Pencil, Printer, Receipt, Search, Users, Wallet, X } from 'lucide-react';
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
/** How often the figures are refreshed while the page is open. */
export const APE_REFRESH_MS = 5000;
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** "2026-11" → "novembre 2026". */
export const monthName = (key?: string | null) => key && /^\d{4}-\d{2}$/.test(key) ? `${MONTH_NAMES[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}` : '';
const whatsapp = (phone: string, text: string) => {
  let number = String(phone || '').replace(/[^0-9]/g, '');
  if (number.length === 9) number = `221${number}`;
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : '';
};

/** Receipt of one collection: one line per child (a reprint from the cash list shows that line only). */
export function printReceipt(receipt: any, year: string) {
  const rows: any[] = receipt.rows?.length ? receipt.rows : [receipt];
  printSchoolDocument('Reçu de cotisation — Association des parents d’élèves', `
    <section><table>
      <tr><th>Reçu n°</th><td>${escapeHtml(receipt.number)}</td></tr>
      <tr><th>Parent</th><td>${escapeHtml(receipt.parentName)}</td></tr>
      <tr><th>Date</th><td>${escapeHtml(frDate(receipt.paidOn))}</td></tr>
      <tr><th>Mode de paiement</th><td>${escapeHtml(METHODS[receipt.paymentMethod] || receipt.paymentMethod)}</td></tr>
    </table></section>
    <section><table>
      <tr><th>Cotisation</th><th>Montant</th></tr>
      ${rows.map(row => `<tr><td>${escapeHtml(`${row.studentName ? `Lait de corps et gel douche — ${row.studentName}` : 'Caisse de l’APE (par parent)'}${row.month ? ` — ${monthName(row.month)}` : ''}`)}</td><td>${escapeHtml(money(row.amount))}</td></tr>`).join('')}
      <tr class="total"><th>Total reçu</th><td>${escapeHtml(money(rows.reduce((sum, row) => sum + row.amount, 0)))} CFA</td></tr>
      ${receipt.note ? `<tr><th>Note</th><td>${escapeHtml(receipt.note)}</td></tr>` : ''}
    </table></section>
    <p class="muted">Cotisations mensuelles de l’association des parents d’élèves — année ${escapeHtml(year)}. Cette somme est gérée par l’APE, séparément des frais de scolarité.</p>
    <div class="signatures"><span>Le parent</span><span>Pour l’APE : ${escapeHtml(receipt.actorName)}</span></div>`, year);
}

/** Parents' association: families and their monthly contributions, plus the association's own cash. */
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
  const [fundText, setFundText] = useState('');
  const [startText, setStartText] = useState('');
  const [exporting, setExporting] = useState(false);

  const yearRef = useRef('');
  const monthRef = useRef('');
  const load = (id = yearRef.current, month = monthRef.current) => apeApi.summary(id || undefined, month || undefined).then(result => {
    setData(result); setYearId(result.year.id); yearRef.current = result.year.id; monthRef.current = result.month; setError('');
  }).catch(e => setError(e.response?.data?.message || 'Chargement impossible.'));
  useEffect(() => { void load(); }, []);
  // Figures stay current while several people collect at the same time (paused when the tab is hidden).
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, APE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  const families = useMemo(() => (data?.families || []).filter((family: any) => (!filter || family.status === filter)
    && (!search.trim() || `${family.name} ${family.phone} ${family.children.map((c: any) => c.name).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()))), [data, filter, search]);
  const familyById = useMemo(() => new Map((data?.families || []).map((family: any) => [family.parentId, family])), [data]);
  const movements = useMemo(() => !data ? [] : [
    ...data.contributions.map((row: any) => ({ id: row.id, kind: 'contribution', date: row.paidOn, number: row.number, label: `${row.studentName ? `Lait de corps et gel douche — ${row.studentName} (${row.parentName})` : `Caisse de l’APE — ${row.parentName}`} · ${monthName(row.month)}`, direction: 'IN', amount: row.amount, method: row.paymentMethod, actor: row.actorName, cancelledAt: row.cancelledAt, cancellationReason: row.cancellationReason, raw: row })),
    ...data.entries.map((row: any) => ({ id: row.id, kind: 'entry', date: row.date, number: row.number, label: row.label + (row.note ? ` — ${row.note}` : ''), direction: row.direction, amount: row.amount, method: row.paymentMethod, actor: row.actorName, cancelledAt: row.cancelledAt, cancellationReason: row.cancellationReason, raw: row })),
  ].sort((a, b) => b.date.localeCompare(a.date)), [data]);

  const saveAmount = async () => {
    try { await apeApi.setAmount(yearId, { amount: digits(amountText), fundAmount: digits(fundText), startMonth: startText || undefined }); setEditingAmount(false); await load(); }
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
          <p className="mt-1 max-w-2xl text-sm text-white/80">Deux cotisations chaque mois, depuis {monthName(data.startMonth)} : le lait de corps et gel douche pour chaque enfant, et la caisse de l’APE une fois par parent. Cet argent appartient à l’association : il est séparé des finances de l’école.</p>
          {!canWrite && <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-semibold"><Eye className="h-3.5 w-3.5"/>Consultation seule</p>}</div>
        <select aria-label="Année scolaire" value={yearId} onChange={e => void load(e.target.value, '')} className="rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm text-white">{data.years.map((year: any) => <option key={year.id} value={year.id} className="text-stone-900">{year.name}{year.isCurrent ? ' (en cours)' : ''}</option>)}</select>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-lg bg-white/10 px-3 py-1.5">Lait de corps et gel douche : <b>{money(data.amount)}</b> par élève et par mois</span>
        <span className="rounded-lg bg-white/10 px-3 py-1.5">Caisse de l’APE : <b>{money(data.fundAmount)}</b> par parent et par mois</span>
        {canWrite && !editingAmount && <button type="button" onClick={() => { setAmountText(String(data.amount || '')); setFundText(String(data.fundAmount || '')); setStartText(data.startMonth || ''); setEditingAmount(true); }} className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 font-semibold hover:bg-white/25"><Pencil className="h-3.5 w-3.5"/>Modifier</button>}
        {editingAmount && <span className="flex flex-wrap items-center gap-2"><label className="text-xs">Par élève<input autoFocus inputMode="numeric" value={amountText} onChange={e => setAmountText(e.target.value)} className="ml-1 w-24 rounded-lg px-2 py-1.5 text-sm text-stone-900"/></label><label className="text-xs">Par parent<input inputMode="numeric" value={fundText} onChange={e => setFundText(e.target.value)} className="ml-1 w-24 rounded-lg px-2 py-1.5 text-sm text-stone-900"/></label><label className="text-xs">Premier mois<select value={startText} onChange={e => setStartText(e.target.value)} className="ml-1 rounded-lg px-2 py-1.5 text-sm text-stone-900">{(data.yearMonths || []).map((month: any) => <option key={month.key} value={month.key}>{month.label}</option>)}</select></label><button type="button" onClick={() => void saveAmount()} className="rounded-lg bg-white px-3 py-1.5 font-semibold text-violet-900">Enregistrer</button><button type="button" onClick={() => setEditingAmount(false)} aria-label="Annuler"><X className="h-4 w-4"/></button></span>}
      </div>
    </section>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-violet-200 bg-violet-50 p-3">
      <span className="text-sm font-semibold text-violet-900">Mois :</span>
      <div className="flex flex-wrap gap-1">{data.months.map((month: any) => <button key={month.key} type="button" onClick={() => void load(yearId, month.key)}
        className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${month.key === data.month ? 'bg-[#3b2f55] text-white' : month.due ? 'bg-white text-violet-900 hover:bg-violet-100' : 'bg-white/60 text-stone-400 hover:bg-white'}`}>{month.label}</button>)}</div>
    </section>

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label={`Lait de corps et gel douche — ${data.monthLabel}`} value={`${t.pupilsPaid} / ${t.pupils} élèves`} hint={`${money(t.hygieneCollected)} sur ${money(t.hygieneExpected)}`}/>
      <Stat label={`Caisse de l’APE — ${data.monthLabel}`} value={`${t.familiesFundPaid} / ${t.families} parents`} hint={`${money(t.fundCollected)} sur ${money(t.fundExpected)} · ${t.paid} famille(s) à jour ce mois`}/>
      <Stat label="Reste dû à ce jour" value={money(t.arrears)} strong={t.arrears ? 'text-rose-700' : 'text-emerald-700'} hint={`${t.dueMonths} mois échus · attendu ${money(t.expectedToDate)}`}/>
      <Stat label="Solde de la caisse" value={money(t.balance)} strong={t.balance < 0 ? 'text-rose-700' : 'text-emerald-700'} hint={`cotisations ${money(t.collected)} · dépenses ${money(t.expenses)}${t.otherIncome ? ` · autres entrées ${money(t.otherIncome)}` : ''}`}/>
    </section>

    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav className="flex gap-1 rounded-xl border border-stone-200 bg-white p-1 shadow-sm">
        {([['families', 'Familles', Users], ['cash', 'Caisse de l’APE', Wallet]] as const).map(([id, label, Icon]) => <button key={id} type="button" onClick={() => setTab(id)} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${tab === id ? 'bg-[#3b2f55] text-white' : 'text-stone-600 hover:bg-stone-100'}`}><Icon className="h-4 w-4"/>{label}</button>)}
      </nav>
      <Link to="/ape/parents" className={`${button} border border-teal-200 bg-teal-50 text-teal-800`}><Users className="h-4 w-4"/>Liste des parents</Link>
      <button type="button" disabled={exporting} onClick={() => void exportExcel()} className={`${button} border border-emerald-200 bg-emerald-50 text-emerald-800`}><Download className="h-4 w-4"/>{exporting ? 'Préparation…' : 'Excel'}</button>
    </div>

    {tab === 'families' && <section className="rounded-2xl border border-stone-200 bg-white shadow-sm">
      <div className="flex flex-wrap gap-2 border-b border-stone-100 p-3">
        <label className="relative min-w-48 flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-stone-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Parent, enfant, téléphone…" className={`${input} pl-8`}/></label>
        <select aria-label="Statut" value={filter} onChange={e => setFilter(e.target.value)} className={`${input} w-auto`}><option value="">Toutes les familles</option><option value="UNPAID">Non payé ({data.monthLabel})</option><option value="PARTIAL">Partiel ({data.monthLabel})</option><option value="PAID">À jour ({data.monthLabel})</option></select>
      </div>
      {!families.length ? <p className="p-8 text-center text-sm text-stone-500">Aucune famille.</p> : <ul className="divide-y divide-stone-100">{families.map((family: any) => {
        const status = STATUS[family.status];
        const late = (row: any) => row.unpaidMonths.length ? ` (${row.unpaidMonths.map(monthName).join(', ')})` : '';
        const reminder = canWrite && family.arrears > 0 ? whatsapp(family.phone, `Bonjour ${family.name}, l’association des parents d’élèves de l’Institut Oumouna Khadija vous rappelle les cotisations mensuelles : ${[family.fund.arrears ? `caisse de l’APE ${money(family.fund.arrears)}${late(family.fund)}` : '', ...family.children.filter((c: any) => c.arrears).map((c: any) => `lait de corps et gel douche de ${c.name} ${money(c.arrears)}${late(c)}`)].filter(Boolean).join(', ')}. Total restant à ce jour : ${money(family.arrears)}. Merci pour votre soutien.`) : '';
        const unpaidMonths = [...new Set([family.fund, ...family.children].flatMap((row: any) => row.unpaidMonths))].sort() as string[];
        return <li key={family.parentId} className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-stone-900">{family.name} <span className="text-xs font-normal text-stone-500">· {family.phone}</span></p>
            <div className="mt-1 flex flex-wrap gap-1.5"><span className={`rounded-md px-2 py-0.5 text-xs font-medium ${STATUS[family.fund.status].className}`}>Caisse APE · {family.fund.status === 'PAID' ? 'payé' : `reste ${money(family.fund.remaining)}`}</span>{family.children.map((child: any) => <span key={child.id} className={`rounded-md px-2 py-0.5 text-xs font-medium ${STATUS[child.status].className}`}>{child.name}{child.classroom ? ` (${child.classroom})` : ''} · {child.status === 'PAID' ? 'payé' : `reste ${money(child.remaining)}`}</span>)}</div>
            {unpaidMonths.length > 0 && <p className="mt-1 text-xs font-semibold text-rose-700">Impayé à ce jour : {money(family.arrears)} · {unpaidMonths.map(monthName).join(', ')}</p>}
            {family.contributions.filter((row: any) => !row.cancelledAt && row.month === data.month).length > 0 && <div className="mt-1 flex flex-wrap gap-1">{family.contributions.filter((row: any) => !row.cancelledAt && row.month === data.month).map((row: any) =>
              <button key={row.id} type="button" onClick={() => printReceipt(row, data.year.name)} className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-200"><Printer className="h-3 w-3"/>{row.studentName ? `${row.studentName.split(' ')[0]} · ` : 'Caisse · '}{money(row.amount)} le {frDate(row.paidOn)}</button>)}</div>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${status.className}`}>{status.label}{family.status !== 'PAID' ? ` · reste ${money(family.remaining)}` : ''}</span>
            {reminder && <a href={reminder} target="_blank" rel="noreferrer" title="Rappel WhatsApp" className="rounded-lg border border-green-200 p-2 text-green-700 hover:bg-green-50"><MessageCircle className="h-4 w-4"/></a>}
            {canWrite && [family.fund, ...family.children].some((row: any) => data.months.some((m: any) => (row.months[m.key] || 0) < (row === family.fund ? data.fundAmount : data.amount))) && <button type="button" onClick={() => setPaying(family)} className={`${button} bg-[#3b2f55] text-white`}><Receipt className="h-4 w-4"/>Encaisser</button>}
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
          {row.kind === 'contribution' && !row.cancelledAt && <button type="button" title="Réimprimer le reçu" onClick={() => printReceipt(row.raw, data.year.name)} className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100"><Printer className="h-4 w-4"/></button>}
          {canWrite && !row.cancelledAt && <button type="button" title="Annuler" aria-label="Annuler" onClick={() => void cancel(row)} className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"><Ban className="h-4 w-4"/></button>}
        </li>)}</ul>}</div>
    </section>}

    {paying && <PayModal family={familyById.get(paying.parentId) || paying} data={data} yearId={yearId} yearName={data.year.name} onClose={() => setPaying(null)} onDone={() => { setPaying(null); void load(); }}/>}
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

/** Collection for one family: choose the months (several at once if needed), the parent's fund and the children. */
function PayModal({ family, data, yearId, yearName, onClose, onDone }: { family: any; data: any; yearId: string; yearName: string; onClose: () => void; onDone: () => void }) {
  const owed = (row: any, month: string, fee: number) => Math.max(0, fee - (row.months?.[month] || 0));
  const openMonths: string[] = data.months.map((m: any) => m.key).filter((month: string) =>
    owed(family.fund, month, data.fundAmount) > 0 || family.children.some((child: any) => owed(child, month, data.amount) > 0));
  const [months, setMonths] = useState<Set<string>>(() => new Set(openMonths.includes(data.month) ? [data.month] : openMonths.slice(0, 1)));
  const [withFund, setWithFund] = useState(true);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(family.children.map((child: any) => child.id)));
  const [paidOn, setPaidOn] = useState(today());
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picked = [...months].sort();
  const fundDue = picked.reduce((sum, month) => sum + owed(family.fund, month, data.fundAmount), 0);
  const childDue = (child: any) => picked.reduce((sum, month) => sum + owed(child, month, data.amount), 0);
  const total = (withFund ? fundDue : 0) + family.children.filter((child: any) => chosen.has(child.id)).reduce((sum: number, child: any) => sum + childDue(child), 0);
  const flip = <T,>(set: Set<T>, value: T) => { const next = new Set(set); if (next.has(value)) next.delete(value); else next.add(value); return next; };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const receipt = await apeApi.contribute({ parentId: family.parentId, studentIds: family.children.filter((child: any) => chosen.has(child.id) && childDue(child) > 0).map((child: any) => child.id),
        includeFund: withFund && fundDue > 0, months: picked, academicYearId: yearId, paidOn, paymentMethod, note: note || undefined });
      if (window.confirm(`Cotisation enregistrée (${receipt.number}) : ${money(receipt.amount)} pour ${receipt.months.map(monthName).join(', ')}. Imprimer le reçu ?`)) printReceipt(receipt, yearName);
      onDone();
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  const status = (due: number) => due > 0 ? <b className="tabular-nums">{money(due)}</b> : <span className="text-xs font-semibold text-emerald-700">déjà payé</span>;
  return <Dialog title={`Cotisation — ${family.name}`} onClose={onClose}>
    <form onSubmit={submit} className="space-y-3 text-sm">
      <fieldset><legend className="mb-1 font-medium text-stone-700">Mois payé(s)</legend>
        <div className="flex flex-wrap gap-1.5">{data.months.map((month: any) => {
          const open = openMonths.includes(month.key);
          return <label key={month.key} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${!open ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : months.has(month.key) ? 'border-[#3b2f55] bg-violet-50 font-semibold' : 'border-stone-200'}`}>
            <input type="checkbox" disabled={!open} checked={open && months.has(month.key)} onChange={() => setMonths(current => flip(current, month.key))}/>{month.label}{!open && ' ✓'}</label>;
        })}</div>
      </fieldset>
      <fieldset className="space-y-2"><legend className="mb-1 font-medium text-stone-700">Caisse de l’APE (par parent)</legend>
        <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border p-2.5 ${withFund && fundDue ? 'border-[#3b2f55] bg-violet-50' : 'border-stone-200'}`}>
          <span className="flex items-center gap-2"><input type="checkbox" disabled={!fundDue} checked={withFund && fundDue > 0} onChange={() => setWithFund(value => !value)}/><span>{family.name}</span></span>
          {status(fundDue)}</label>
      </fieldset>
      <fieldset className="space-y-2"><legend className="mb-1 font-medium text-stone-700">Lait de corps et gel douche (par enfant)</legend>
        {family.children.map((child: any) => {
          const due = childDue(child);
          return <label key={child.id} className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border p-2.5 ${chosen.has(child.id) && due ? 'border-[#3b2f55] bg-violet-50' : 'border-stone-200'}`}>
            <span className="flex items-center gap-2"><input type="checkbox" disabled={!due} checked={chosen.has(child.id) && due > 0} onChange={() => setChosen(current => flip(current, child.id))}/><span>{child.name}{child.classroom && <span className="text-xs text-stone-500"> · {child.classroom}</span>}</span></span>
            {status(due)}</label>;
        })}
      </fieldset>
      <p className="flex items-center justify-between rounded-lg bg-stone-50 p-3"><span>Total à encaisser{picked.length > 1 ? ` (${picked.length} mois)` : ''}</span><b className="text-lg tabular-nums">{money(total)}</b></p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="font-medium text-stone-700">Date<input required type="date" max={today()} value={paidOn} onChange={e => setPaidOn(e.target.value)} className={`${input} mt-1`}/></label>
        <label className="font-medium text-stone-700">Mode de paiement<select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className={`${input} mt-1`}>{Object.entries(METHODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <label className="block font-medium text-stone-700">Note<input value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={`${input} mt-1`} placeholder="Facultatif"/></label>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-3"><button type="button" onClick={onClose} className={`${button} border border-stone-200`}>Annuler</button><button type="submit" disabled={busy || total <= 0} className={`${button} bg-[#3b2f55] text-white`}>{busy ? 'Enregistrement…' : `Encaisser ${money(total)}`}</button></div>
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
