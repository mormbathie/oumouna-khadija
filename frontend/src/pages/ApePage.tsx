import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownCircle, ArrowUpCircle, Ban, Download, Eye, HandHeart, MessageCircle, Pencil, Printer, Receipt, Search, Users, Wallet, X } from 'lucide-react';
import { apeApi } from '../services/api';
import { TransactionSheet, apeMovements } from '../components/home/TransactionSheet';
import type { TransactionDetail } from '../components/home/TransactionSheet';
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

/** One receipt: one line per child and month (a reprint from the cash list shows that line only). */
function receiptHtml(receipt: any, year: string) {
  const rows: any[] = receipt.rows?.length ? receipt.rows : [receipt];
  return `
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
    <div class="signatures"><span>Le parent</span><span>Pour l’APE : ${escapeHtml(receipt.actorName)}</span></div>`;
}

export function printReceipt(receipt: any, year: string) {
  printSchoolDocument('Reçu de cotisation — Association des parents d’élèves', receiptHtml(receipt, year), year);
}

/** Every receipt of a batch, one per page. */
function printReceipts(receipts: any[], year: string) {
  printSchoolDocument('Reçus de cotisation — Association des parents d’élèves',
    receipts.map((receipt, index) => `<div style="${index < receipts.length - 1 ? 'page-break-after:always;' : ''}">${receiptHtml(receipt, year)}</div>`).join(''), year);
}

/** What a family still owes for the given months (fund + every child). */
const dueFor = (family: any, months: string[], amount: number, fundAmount: number) => months.reduce((sum, month) =>
  sum + Math.max(0, fundAmount - (family.fund.months?.[month] || 0)) + family.children.reduce((total: number, child: any) => total + Math.max(0, amount - (child.months?.[month] || 0)), 0), 0);

/** Parents' association: families and their monthly contributions, plus the association's own cash. */
export function ApePage() {
  const { hasRole } = useAuth();
  const canWrite = hasRole(['ASSOCIATION_PARENTS', 'ADMIN']);
  const [yearId, setYearId] = useState('');
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<'families' | 'cash'>('families');
  // 'TODO': not paid yet or partly paid (default); 'PAID': fully paid; '': every family.
  const [filter, setFilter] = useState<'TODO' | 'PAID' | ''>('TODO');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [paying, setPaying] = useState<any>(null);
  const [entryFor, setEntryFor] = useState<'IN' | 'OUT' | null>(null);
  const [editingAmount, setEditingAmount] = useState(false);
  const [amountText, setAmountText] = useState('');
  const [fundText, setFundText] = useState('');
  const [startText, setStartText] = useState('');
  const [exporting, setExporting] = useState(false);
  const [list, setList] = useState<string | null>(null); // '' all, 'mine', a collector id, 'none'
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [distributing, setDistributing] = useState(false);
  // The month bar scrolls sideways to the chosen month — only itself, never the page, and only when the month changes
  // (the figures refresh every few seconds: the page must not jump while someone scrolls the list).
  const monthBar = useRef<HTMLDivElement>(null);
  const shownMonth = data?.month;
  useEffect(() => {
    const bar = monthBar.current;
    const button = bar?.querySelector<HTMLElement>(`[data-month="${shownMonth}"]`);
    if (bar && button) bar.scrollLeft = button.offsetLeft - bar.offsetLeft - (bar.clientWidth - button.offsetWidth) / 2;
  }, [shownMonth]);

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

  // Each collector starts on their own list when they have one.
  useEffect(() => {
    if (!data || list !== null) return;
    setList(data.me && data.families.some((family: any) => family.collector?.id === data.me) ? 'mine' : '');
  }, [data, list]);
  const toCollect = (family: any) => family.status !== 'PAID' || Number(family.arrears || 0) > 0;
  const inList = (family: any) => !list ? true : list === 'mine' ? family.collector?.id === data?.me : list === 'none' ? !family.collector : family.collector?.id === list;
  const families = useMemo(() => (data?.families || []).filter((family: any) => inList(family) && (!filter || (filter === 'PAID') === !toCollect(family))
    && (!search.trim() || `${family.name} ${family.phone} ${family.children.map((c: any) => c.name).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()))), [data, filter, search, list]);
  const chosen = useMemo(() => (data?.families || []).filter((family: any) => selected.has(family.parentId)), [data, selected]);
  const toggleFamily = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allShown = families.length > 0 && families.every((family: any) => selected.has(family.parentId));
  const toggleAll = () => setSelected(current => {
    const next = new Set(current);
    if (allShown) families.forEach((family: any) => next.delete(family.parentId)); else families.forEach((family: any) => next.add(family.parentId));
    return next;
  });
  const assignTo = async (collectorId: string) => {
    if (!chosen.length) return;
    const target = collectorId === 'none' ? null : collectorId;
    const name = target ? data.collectors.find((c: any) => c.id === target)?.name : '';
    if (!window.confirm(target ? `Mettre ${chosen.length} famille(s) sur la liste de ${name} ?` : `Retirer ${chosen.length} famille(s) de leur liste ?`)) return;
    setAssigning(true);
    try { await apeApi.assign(chosen.map((family: any) => family.parentId), target); setSelected(new Set()); await load(); }
    catch (e: any) { alert(e.response?.data?.message || 'Attribution impossible.'); }
    finally { setAssigning(false); }
  };
  const familyById = useMemo(() => new Map((data?.families || []).map((family: any) => [family.parentId, family])), [data]);
  const movements = useMemo(() => !data ? [] : [
    ...data.contributions.map((row: any) => ({ id: row.id, kind: 'contribution', date: row.paidOn, number: row.number, label: `${row.studentName ? `Lait de corps et gel douche — ${row.studentName} (${row.parentName})` : `Caisse de l’APE — ${row.parentName}`} · ${monthName(row.month)}`, direction: 'IN', amount: row.amount, method: row.paymentMethod, actor: row.actorName, cancelledAt: row.cancelledAt, cancellationReason: row.cancellationReason, raw: row })),
    ...data.entries.map((row: any) => ({ id: row.id, kind: 'entry', date: row.date, number: row.number, label: row.label + (row.note ? ` — ${row.note}` : ''), direction: row.direction, amount: row.amount, method: row.paymentMethod, actor: row.actorName, cancelledAt: row.cancelledAt, cancellationReason: row.cancellationReason, raw: row })),
  ].sort((a, b) => b.date.localeCompare(a.date)), [data]);
  // Touching a line shows its details (the whole receipt for a contribution), like a payment app.
  const details = useMemo(() => new Map(apeMovements(data).map(movement => [movement.key, movement.detail])), [data]);
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const closeDetail = useCallback(() => setDetail(null), []);
  const detailOf = (row: any) => details.get(row.kind === 'contribution' ? `c-${String(row.number).replace(/^(APE-\d{4}-[0-9A-F]+)-\d+$/i, '$1')}` : `e-${row.id}`) || null;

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
  return <div className="mx-auto w-full min-w-0 max-w-6xl space-y-4 sm:space-y-5">
    <TransactionSheet detail={detail} onClose={closeDetail} />
    <section className="rounded-2xl bg-gradient-to-br from-[#3b2f55] via-[#4a3b6b] to-[#6b5b26] p-4 text-white shadow-lg sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-wider text-violet-200">Association des parents d’élèves</p>
          <h2 className="mt-1 flex items-center gap-2 text-lg font-bold sm:text-2xl"><HandHeart className="h-6 w-6 shrink-0"/>Cotisations et caisse de l’APE</h2>
          <p className="mt-1 max-w-2xl text-sm text-white/80">Deux cotisations chaque mois, depuis {monthName(data.startMonth)} : le lait de corps et gel douche pour chaque élève interne, et la caisse de l’APE une fois par parent ({data.boardersOnly === false ? 'tous les parents' : 'parents d’internes seulement'}). Cet argent appartient à l’association : il est séparé des finances de l’école.</p>
          {!canWrite && <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-semibold"><Eye className="h-3.5 w-3.5"/>Consultation seule</p>}</div>
        <select aria-label="Année scolaire" value={yearId} onChange={e => void load(e.target.value, '')} className="w-full rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm text-white sm:w-auto">{data.years.map((year: any) => <option key={year.id} value={year.id} className="text-stone-900">{year.name}{year.isCurrent ? ' (en cours)' : ''}</option>)}</select>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs sm:text-sm">
        <span className="rounded-lg bg-white/10 px-3 py-1.5">Lait de corps et gel douche : <b>{money(data.amount)}</b> par élève et par mois</span>
        <span className="rounded-lg bg-white/10 px-3 py-1.5">Caisse de l’APE : <b>{money(data.fundAmount)}</b> par parent et par mois</span>
        {canWrite && !editingAmount && <button type="button" onClick={() => { setAmountText(String(data.amount || '')); setFundText(String(data.fundAmount || '')); setStartText(data.startMonth || ''); setEditingAmount(true); }} className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 font-semibold hover:bg-white/25"><Pencil className="h-3.5 w-3.5"/>Modifier</button>}
        {editingAmount && <span className="grid w-full grid-cols-2 items-end gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center"><label className="text-xs">Par interne / mois<input autoFocus inputMode="numeric" value={amountText} onChange={e => setAmountText(e.target.value)} className="mt-1 block w-full rounded-lg px-2 py-1.5 text-sm text-stone-900 sm:w-24"/></label><label className="text-xs">Par parent / mois<input inputMode="numeric" value={fundText} onChange={e => setFundText(e.target.value)} className="mt-1 block w-full rounded-lg px-2 py-1.5 text-sm text-stone-900 sm:w-24"/></label><label className="col-span-2 text-xs">Premier mois<select value={startText} onChange={e => setStartText(e.target.value)} className="mt-1 block w-full rounded-lg px-2 py-1.5 text-sm text-stone-900 sm:w-auto">{(data.yearMonths || []).map((month: any) => <option key={month.key} value={month.key}>{month.label}</option>)}</select></label><button type="button" onClick={() => void saveAmount()} className="rounded-lg bg-white px-3 py-2 font-semibold text-violet-900">Enregistrer</button><button type="button" onClick={() => setEditingAmount(false)} className="rounded-lg bg-white/15 px-3 py-2 font-semibold">Annuler</button></span>}
      </div>
    </section>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    <section className="min-w-0 rounded-2xl border border-violet-200 bg-violet-50 p-3">
      <p className="mb-2 text-sm font-semibold text-violet-900">Mois : <span className="font-bold">{data.monthLabel}</span></p>
      <div ref={monthBar} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">{data.months.map((month: any) => <button key={month.key} type="button" onClick={() => void load(yearId, month.key)}
        data-month={month.key}
        className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold ${month.key === data.month ? 'bg-[#3b2f55] text-white' : month.due ? 'bg-white text-violet-900 hover:bg-violet-100' : 'bg-white/60 text-stone-400 hover:bg-white'}`}>{month.label}</button>)}</div>
    </section>

    <section className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      <Stat label={`Lait de corps et gel douche — ${data.monthLabel}`} value={`${t.pupilsPaid} / ${t.pupils} internes`} hint={`${money(t.hygieneCollected)} sur ${money(t.hygieneExpected)}`}/>
      <Stat label={`Caisse de l’APE — ${data.monthLabel}`} value={`${t.familiesFundPaid} / ${t.families} parents`} hint={`${money(t.fundCollected)} sur ${money(t.fundExpected)} · ${t.paid} famille(s) à jour ce mois`}/>
      <Stat label="Reste dû à ce jour" value={money(t.arrears)} strong={t.arrears ? 'text-rose-700' : 'text-emerald-700'} hint={`${t.dueMonths} mois échus · attendu ${money(t.expectedToDate)}`}/>
      <Stat label="Solde de la caisse" value={money(t.balance)} strong={t.balance < 0 ? 'text-rose-700' : 'text-emerald-700'} hint={`cotisations ${money(t.collected)} · dépenses ${money(t.expenses)}${t.otherIncome ? ` · autres entrées ${money(t.otherIncome)}` : ''}`}/>
    </section>

    <div className="flex flex-wrap items-center gap-2 sm:justify-between">
      <nav className="flex w-full gap-1 rounded-xl border border-stone-200 bg-white p-1 shadow-sm sm:w-auto">
        {([['families', 'Familles', Users], ['cash', 'Caisse de l’APE', Wallet]] as const).map(([id, label, Icon]) => <button key={id} type="button" onClick={() => setTab(id)} className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold sm:flex-none ${tab === id ? 'bg-[#3b2f55] text-white' : 'text-stone-600 hover:bg-stone-100'}`}><Icon className="h-4 w-4"/>{label}</button>)}
      </nav>
      <Link to="/ape/parents" className={`${button} flex-1 whitespace-nowrap border border-teal-200 bg-teal-50 text-teal-800 sm:flex-none`}><Users className="h-4 w-4"/>Liste des parents</Link>
      <button type="button" disabled={exporting} onClick={() => void exportExcel()} className={`${button} flex-1 border border-emerald-200 bg-emerald-50 text-emerald-800 sm:flex-none`}><Download className="h-4 w-4"/>{exporting ? 'Préparation…' : 'Excel'}</button>
    </div>

    {tab === 'families' && <section className="rounded-2xl border border-stone-200 bg-white shadow-sm">
      <div className="flex flex-wrap gap-2 border-b border-stone-100 p-3">
        <label className="relative w-full sm:w-auto sm:min-w-48 sm:flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-stone-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Parent, enfant, téléphone…" className={`${input} pl-8`}/></label>
        <select aria-label="Liste" value={list ?? ''} onChange={e => { setList(e.target.value); setSelected(new Set()); }} className={`${input} sm:w-auto`}>
          <option value="">Toutes les listes</option>
          {data.me && <option value="mine">Ma liste ({data.families.filter((f: any) => f.collector?.id === data.me).length})</option>}
          {(data.collectors || []).filter((c: any) => c.id !== data.me).map((c: any) => <option key={c.id} value={c.id}>Liste de {c.name} ({data.families.filter((f: any) => f.collector?.id === c.id).length})</option>)}
          <option value="none">Sans liste ({data.families.filter((f: any) => !f.collector).length})</option>
        </select>
      </div>
      {(() => {
        const listed = data.families.filter(inList);
        const todo = listed.filter(toCollect).length;
        const tabs: { value: 'TODO' | 'PAID' | ''; label: string; count: number; tone: string }[] = [
          { value: 'TODO', label: 'À encaisser', count: todo, tone: 'bg-rose-600 text-white' },
          { value: 'PAID', label: 'Déjà payé', count: listed.length - todo, tone: 'bg-emerald-600 text-white' },
          { value: '', label: 'Toutes', count: listed.length, tone: 'bg-stone-800 text-white' },
        ];
        return <div role="tablist" aria-label="Statut des familles" className="grid grid-cols-3 gap-1.5 border-b border-stone-100 p-3">
          {tabs.map(item => <button key={item.value || 'all'} type="button" role="tab" aria-selected={filter === item.value} onClick={() => { setFilter(item.value); setSelected(new Set()); }}
            className={`min-h-11 rounded-xl px-2 text-sm font-semibold transition ${filter === item.value ? item.tone : 'bg-stone-100 text-stone-600'}`}>
            {item.label} <span className="opacity-80">({item.count})</span></button>)}
        </div>;
      })()}
      {canWrite && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-3 py-2 text-xs text-stone-600 sm:px-4">
        <span>{data.families.filter((f: any) => !f.collector).length} famille(s) sans liste · {(data.collectors || []).length} membre(s) du bureau</span>
        <button type="button" onClick={() => setDistributing(true)} className={`${button} border border-violet-200 bg-violet-50 text-violet-900`}><Users className="h-4 w-4"/>Répartir les familles</button>
      </div>}
      {canWrite && families.length > 0 && <label className="flex cursor-pointer items-center gap-2 border-b border-stone-100 px-3 py-2.5 text-sm font-medium text-stone-700 sm:px-4">
        <input type="checkbox" className="h-5 w-5 accent-[#3b2f55]" checked={allShown} onChange={toggleAll}/>Tout cocher ({families.length} famille{families.length > 1 ? 's' : ''} affichée{families.length > 1 ? 's' : ''})</label>}
      {!families.length ? <p className="p-8 text-center text-sm text-stone-500">{filter === 'TODO' ? 'Toutes les familles affichées ont payé.' : filter === 'PAID' ? 'Aucune famille n’a encore tout payé.' : list === 'mine' ? 'Aucune famille sur votre liste.' : 'Aucune famille.'}</p> : <ul className="divide-y divide-stone-100">{families.map((family: any) => {
        const status = STATUS[family.status];
        const late = (row: any) => row.unpaidMonths.length ? ` (${row.unpaidMonths.map(monthName).join(', ')})` : '';
        const reminder = canWrite && family.arrears > 0 ? whatsapp(family.phone, `Bonjour ${family.name}, l’association des parents d’élèves de l’Institut Oumouna Khadija vous rappelle les cotisations mensuelles : ${[family.fund.arrears ? `caisse de l’APE ${money(family.fund.arrears)}${late(family.fund)}` : '', ...family.children.filter((c: any) => c.arrears).map((c: any) => `lait de corps et gel douche de ${c.name} ${money(c.arrears)}${late(c)}`)].filter(Boolean).join(', ')}. Total restant à ce jour : ${money(family.arrears)}. Merci pour votre soutien.`) : '';
        const unpaidMonths = [...new Set([family.fund, ...family.children].flatMap((row: any) => row.unpaidMonths))].sort() as string[];
        return <li key={family.parentId} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:p-4">
          <div className="w-full min-w-0 sm:flex-1">
            <div className="flex items-start justify-between gap-2">
              {canWrite && <input type="checkbox" aria-label={`Choisir ${family.name}`} className="mt-0.5 h-5 w-5 shrink-0 accent-[#3b2f55]" checked={selected.has(family.parentId)} onChange={() => toggleFamily(family.parentId)}/>}
              <p className="min-w-0 flex-1 font-semibold text-stone-900 [overflow-wrap:anywhere]">{family.name}<span className="block text-xs font-normal text-stone-500">{family.phone}{family.collector ? ` · liste de ${family.collector.name}` : ''}</span></p>
              <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold sm:hidden ${status.className}`}>{status.label}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5"><span className={`max-w-full rounded-md px-2 py-1 text-xs font-medium ${STATUS[family.fund.status].className}`}>Caisse APE · {family.fund.status === 'PAID' ? 'payé' : `reste ${money(family.fund.remaining)}`}</span>{family.children.map((child: any) => <span key={child.id} className={`max-w-full rounded-md px-2 py-1 text-xs font-medium [overflow-wrap:anywhere] ${STATUS[child.status].className}`}>{child.name}{child.classroom ? ` (${child.classroom})` : ''} · {child.status === 'PAID' ? 'payé' : `reste ${money(child.remaining)}`}</span>)}</div>
            {unpaidMonths.length > 0 && <p className="mt-2 text-xs font-semibold text-rose-700">Impayé à ce jour : {money(family.arrears)} · {unpaidMonths.map(monthName).join(', ')}</p>}
            {family.contributions.filter((row: any) => !row.cancelledAt && row.month === data.month).length > 0 && <div className="mt-1 flex flex-wrap gap-1">{family.contributions.filter((row: any) => !row.cancelledAt && row.month === data.month).map((row: any) =>
              <button key={row.id} type="button" onClick={() => printReceipt(row, data.year.name)} className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-700 hover:bg-stone-200"><Printer className="h-3 w-3"/>{row.studentName ? `${row.studentName.split(' ')[0]} · ` : 'Caisse · '}{money(row.amount)} le {frDate(row.paidOn)}</button>)}</div>}
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0 sm:justify-end">
            <span className={`hidden whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold sm:inline ${status.className}`}>{status.label}{family.status !== 'PAID' ? ` · reste ${money(family.remaining)}` : ''}</span>
            {reminder && <a href={reminder} target="_blank" rel="noreferrer" title="Rappel WhatsApp" aria-label="Rappel WhatsApp" className="shrink-0 rounded-lg border border-green-200 p-2.5 text-green-700 hover:bg-green-50"><MessageCircle className="h-4 w-4"/></a>}
            {canWrite && [family.fund, ...family.children].some((row: any) => data.months.some((m: any) => (row.months[m.key] || 0) < (row === family.fund ? data.fundAmount : data.amount))) && <button type="button" onClick={() => setPaying(family)} className={`${button} flex-1 bg-[#3b2f55] py-2.5 text-white sm:flex-none`}><Receipt className="h-4 w-4"/>Encaisser</button>}
          </div>
        </li>;
      })}</ul>}
    </section>}

    {tab === 'families' && canWrite && chosen.length > 0 && <div className="sticky bottom-20 z-30 rounded-2xl border border-violet-200 bg-white p-3 shadow-xl sm:bottom-4">
      <p className="text-sm font-semibold text-stone-900">{chosen.length} famille{chosen.length > 1 ? 's' : ''} cochée{chosen.length > 1 ? 's' : ''} · reste dû pour {data.monthLabel} : {money(chosen.reduce((sum: number, family: any) => sum + dueFor(family, [data.month], data.amount, data.fundAmount), 0))}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <button type="button" onClick={() => setBatchOpen(true)} className={`${button} col-span-2 bg-[#3b2f55] py-2.5 text-white`}><Receipt className="h-4 w-4"/>Encaisser en lot</button>
        <select aria-label="Attribuer à une liste" disabled={assigning} value="" onChange={e => e.target.value && void assignTo(e.target.value)} className={`${input} sm:w-auto`}>
          <option value="">Liste de…</option>
          {(data.collectors || []).map((c: any) => <option key={c.id} value={c.id}>{c.name}{c.id === data.me ? ' (moi)' : ''}</option>)}
          <option value="none">Retirer de leur liste</option>
        </select>
        <button type="button" onClick={() => setSelected(new Set())} className={`${button} border border-stone-200`}>Décocher</button>
      </div>
    </div>}

    {tab === 'cash' && <section className="space-y-3">
      {canWrite && <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
        <button type="button" onClick={() => setEntryFor('OUT')} className={`${button} bg-rose-700 text-white`}><ArrowUpCircle className="h-4 w-4"/>Dépense de l’APE</button>
        <button type="button" onClick={() => setEntryFor('IN')} className={`${button} bg-emerald-700 text-white`}><ArrowDownCircle className="h-4 w-4"/>Autre entrée (don, vente…)</button>
      </div>}
      <div className="rounded-2xl border border-stone-200 bg-white shadow-sm">{!movements.length ? <p className="p-8 text-center text-sm text-stone-500">Aucun mouvement cette année.</p>
        : <ul className="divide-y divide-stone-100">{movements.map(row => <li key={row.id} className={`flex items-start gap-3 p-3 sm:items-center sm:p-4 ${row.cancelledAt ? 'bg-stone-50 opacity-70' : ''}`}>
          <span className={`shrink-0 rounded-full p-1.5 ${row.direction === 'IN' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{row.direction === 'IN' ? <ArrowDownCircle className="h-4 w-4"/> : <ArrowUpCircle className="h-4 w-4"/>}</span>
          <button type="button" onClick={() => setDetail(detailOf(row))} title="Voir le détail" className="min-w-0 flex-1 rounded-lg text-left hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-amber-500"><p className={`text-sm font-semibold text-stone-900 [overflow-wrap:anywhere] ${row.cancelledAt ? 'line-through' : ''}`}>{row.label}</p>
            <p className="text-xs text-stone-500 [overflow-wrap:anywhere]">{frDate(row.date)} · {METHODS[row.method] || row.method} · {row.number} · {row.actor}</p>
            {row.cancelledAt && <p className="text-xs font-semibold text-rose-700">Annulé — {row.cancellationReason}</p>}</button>
          <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
          <span className={`whitespace-nowrap font-bold tabular-nums ${row.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'} ${row.cancelledAt ? 'line-through' : ''}`}>{row.direction === 'IN' ? '+' : '−'}{money(row.amount)}</span>
          <span className="flex">{row.kind === 'contribution' && !row.cancelledAt && <button type="button" title="Réimprimer le reçu" onClick={() => printReceipt(row.raw, data.year.name)} className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100"><Printer className="h-4 w-4"/></button>}
          {canWrite && !row.cancelledAt && <button type="button" title="Annuler" aria-label="Annuler" onClick={() => void cancel(row)} className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"><Ban className="h-4 w-4"/></button>}</span>
          </div>
        </li>)}</ul>}</div>
    </section>}

    {paying && <PayModal family={familyById.get(paying.parentId) || paying} data={data} yearId={yearId} yearName={data.year.name} onClose={() => setPaying(null)} onDone={() => { setPaying(null); void load(); }}/>}
    {distributing && <DistributeModal data={data} yearId={yearId} onClose={() => setDistributing(false)} onDone={() => { setDistributing(false); setList(''); void load(); }}/>}
    {batchOpen && <BatchModal families={chosen} data={data} yearId={yearId} onClose={() => setBatchOpen(false)} onDone={() => { setBatchOpen(false); setSelected(new Set()); void load(); }}/>}
    {entryFor && <EntryModal direction={entryFor} onClose={() => setEntryFor(null)} onDone={() => { setEntryFor(null); void load(); }}/>}
  </div>;
}

function Stat({ label, value, hint, strong = 'text-stone-900' }: { label: string; value: string; hint?: string; strong?: string }) {
  return <div className="min-w-0 rounded-2xl border border-stone-200 bg-white p-3 shadow-sm sm:p-4"><p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500 [overflow-wrap:anywhere] sm:text-xs">{label}</p><p className={`mt-1 text-base font-bold tabular-nums sm:text-xl ${strong}`}>{value}</p>{hint && <p className="mt-0.5 text-[11px] text-stone-500 [overflow-wrap:anywhere] sm:text-xs">{hint}</p>}</div>;
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/50 sm:items-center sm:p-4" role="dialog" aria-modal="true">
    <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-stone-100 bg-white px-4 py-3 sm:px-5 sm:py-4"><h3 className="min-w-0 font-bold text-stone-900 [overflow-wrap:anywhere]">{title}</h3><button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"><X className="h-5 w-5"/></button></div>
      <div className="p-4 sm:p-5">{children}</div>
    </div>
  </div>;
}

/**
 * Several months in one go: "3 mois" ticks the first three months still open, from the first one.
 * The ticked months stay editable one by one below.
 */
function MonthCount({ count, picked, pick, from }: { count: number; picked: string[]; pick: (count: number) => void; from: string[] }) {
  const current = picked.length && picked.every((month, index) => month === from[index]) ? picked.length : 0;
  return <div className="mb-2 rounded-lg bg-stone-50 p-2">
    <p className="mb-1.5 text-xs text-stone-600">Payer plusieurs mois d’un coup, à partir de {monthName(from[0])} :</p>
    <div className="flex flex-wrap gap-1.5">{Array.from({ length: count }, (_, index) => index + 1).map(n => <button key={n} type="button" onClick={() => pick(n)}
      className={`min-w-11 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${current === n ? 'bg-[#3b2f55] text-white' : 'border border-stone-200 bg-white text-stone-700 hover:bg-violet-50'}`}>
      {n === count && count > 1 ? `Tout (${n} mois)` : `${n} mois`}</button>)}</div>
    {current > 1 && <p className="mt-1.5 text-xs font-semibold text-violet-900">De {monthName(from[0])} à {monthName(from[current - 1])}</p>}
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
        {openMonths.length > 1 && <MonthCount count={openMonths.length} picked={picked} pick={count => setMonths(new Set(openMonths.slice(0, count)))} from={openMonths}/>}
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
      <fieldset className="space-y-2"><legend className="mb-1 font-medium text-stone-700">Lait de corps et gel douche (par élève interne)</legend>
        {!family.children.length && <p className="rounded-lg bg-stone-50 p-2.5 text-xs text-stone-500">Aucun enfant interne : seule la caisse de l’APE est due.</p>}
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

/** Shares the families evenly between the board members who collect, in alphabetical order. */
function DistributeModal({ data, yearId, onClose, onDone }: { data: any; yearId: string; onClose: () => void; onDone: () => void }) {
  const collectors: any[] = data.collectors || [];
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(collectors.map(c => c.id)));
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [plan, setPlan] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const payload = (preview: boolean) => ({ academicYearId: yearId, collectorIds: [...chosen], onlyUnassigned, preview });
  useEffect(() => {
    if (!chosen.size) { setPlan(null); return; }
    let live = true;
    apeApi.distribute(payload(true)).then(result => { if (live) { setPlan(result); setError(''); } }).catch(e => { if (live) { setPlan(null); setError(e.response?.data?.message || 'Aperçu impossible.'); } });
    return () => { live = false; };
  }, [chosen, onlyUnassigned]);
  const flip = (id: string) => setChosen(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const submit = async () => {
    setBusy(true); setError('');
    try { await apeApi.distribute(payload(false)); onDone(); }
    catch (e: any) { setError(e.response?.data?.message || 'Répartition impossible.'); }
    finally { setBusy(false); }
  };
  return <Dialog title="Répartir les familles" onClose={onClose}>
    <div className="space-y-3 text-sm">
      {!collectors.length ? <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Aucun membre du bureau de l’APE n’a de compte. Donnez d’abord un compte « bureau de l’APE » aux personnes qui encaissent.</p> : <>
        <fieldset><legend className="mb-1 font-medium text-stone-700">Entre qui ?</legend>
          <div className="space-y-1.5">{collectors.map(c => <label key={c.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 ${chosen.has(c.id) ? 'border-[#3b2f55] bg-violet-50' : 'border-stone-200'}`}>
            <input type="checkbox" className="h-5 w-5 accent-[#3b2f55]" checked={chosen.has(c.id)} onChange={() => flip(c.id)}/>{c.name}</label>)}</div>
        </fieldset>
        <fieldset className="space-y-1.5"><legend className="mb-1 font-medium text-stone-700">Quelles familles ?</legend>
          <label className="flex items-start gap-2"><input type="radio" className="mt-1" checked={!onlyUnassigned} onChange={() => setOnlyUnassigned(false)}/><span>Toutes les familles <span className="block text-xs text-stone-500">Les listes sont refaites entièrement.</span></span></label>
          <label className="flex items-start gap-2"><input type="radio" className="mt-1" checked={onlyUnassigned} onChange={() => setOnlyUnassigned(true)}/><span>Seulement les familles sans liste <span className="block text-xs text-stone-500">Les listes déjà faites sont gardées.</span></span></label>
        </fieldset>
        {plan && <div className="rounded-lg border border-stone-200"><p className="border-b border-stone-100 bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-600">{plan.families} familles, par ordre alphabétique</p>
          <ul className="divide-y divide-stone-100">{plan.plan.map((row: any) => <li key={row.collectorId} className="px-3 py-2"><p className="flex justify-between gap-2 font-semibold"><span className="[overflow-wrap:anywhere]">{row.collectorName}</span><span className="shrink-0">{row.count} familles</span></p>
            {row.count > 0 && <p className="text-xs text-stone-500 [overflow-wrap:anywhere]">de {row.from} à {row.to}</p>}</li>)}</ul></div>}
      </>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-3"><button type="button" onClick={onClose} className={`${button} border border-stone-200`}>Annuler</button>
        <button type="button" disabled={busy || !plan || !chosen.size} onClick={() => void submit()} className={`${button} bg-[#3b2f55] text-white`}>{busy ? 'Répartition…' : 'Répartir'}</button></div>
    </div>
  </Dialog>;
}

/** Batch collection: the chosen families pay everything they still owe for the chosen months (one receipt each). */
function BatchModal({ families, data, yearId, onClose, onDone }: { families: any[]; data: any; yearId: string; onClose: () => void; onDone: () => void }) {
  const [months, setMonths] = useState<Set<string>>(() => new Set([data.month]));
  // "N months at once" starts from the month shown on the page.
  const batchMonths: string[] = data.months.map((m: any) => m.key).filter((key: string) => key >= data.month);
  const [paidOn, setPaidOn] = useState(today());
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picked = [...months].sort();
  const lines = families.map(family => ({ family, due: dueFor(family, picked, data.amount, data.fundAmount) }));
  const paying = lines.filter(line => line.due > 0);
  const total = paying.reduce((sum, line) => sum + line.due, 0);
  const flip = (month: string) => setMonths(current => { const next = new Set(current); if (next.has(month)) next.delete(month); else next.add(month); return next; });
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const result = await apeApi.batch({ parentIds: paying.map(line => line.family.parentId), months: picked, academicYearId: yearId, paidOn, paymentMethod, note: note || undefined });
      if (window.confirm(`${result.receipts.length} reçu(s) enregistré(s) : ${money(result.amount)} pour ${result.months.map(monthName).join(', ')}.${result.skipped.length ? `\nDéjà à jour : ${result.skipped.join(', ')}.` : ''}\n\nImprimer les reçus ?`)) printReceipts(result.receipts, result.yearName);
      onDone();
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };
  return <Dialog title={`Encaissement en lot — ${families.length} famille${families.length > 1 ? 's' : ''}`} onClose={onClose}>
    <form onSubmit={submit} className="space-y-3 text-sm">
      <p className="rounded-lg bg-violet-50 p-2.5 text-xs text-violet-900">Pour chaque famille : la caisse de l’APE et le lait de corps et gel douche de chaque enfant interne, pour les mois cochés. Ce qui est déjà payé est ignoré. Un reçu par famille.</p>
      <fieldset><legend className="mb-1 font-medium text-stone-700">Mois payé(s)</legend>
        {batchMonths.length > 1 && <MonthCount count={batchMonths.length} picked={picked} pick={count => setMonths(new Set(batchMonths.slice(0, count)))} from={batchMonths}/>}
        <div className="flex flex-wrap gap-1.5">{data.months.map((month: any) => <label key={month.key} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${months.has(month.key) ? 'border-[#3b2f55] bg-violet-50 font-semibold' : 'border-stone-200'}`}>
          <input type="checkbox" checked={months.has(month.key)} onChange={() => flip(month.key)}/>{month.label}</label>)}</div>
      </fieldset>
      <ul className="max-h-60 divide-y divide-stone-100 overflow-y-auto rounded-lg border border-stone-200">{lines.map(({ family, due }) => <li key={family.parentId} className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">{family.name}<span className="block text-xs text-stone-500">{family.children.length ? `${family.children.length} interne${family.children.length > 1 ? 's' : ''} + caisse` : 'caisse seulement'}</span></span>
        {due > 0 ? <b className="shrink-0 tabular-nums">{money(due)}</b> : <span className="shrink-0 text-xs font-semibold text-emerald-700">déjà à jour</span>}</li>)}</ul>
      <p className="flex items-center justify-between rounded-lg bg-stone-50 p-3"><span>Total à encaisser · {paying.length} reçu{paying.length > 1 ? 's' : ''}</span><b className="text-lg tabular-nums">{money(total)}</b></p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="font-medium text-stone-700">Date<input required type="date" max={today()} value={paidOn} onChange={e => setPaidOn(e.target.value)} className={`${input} mt-1`}/></label>
        <label className="font-medium text-stone-700">Mode de paiement<select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className={`${input} mt-1`}>{Object.entries(METHODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <label className="block font-medium text-stone-700">Note<input value={note} onChange={e => setNote(e.target.value)} maxLength={300} className={`${input} mt-1`} placeholder="Facultatif"/></label>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-stone-100 pt-3"><button type="button" onClick={onClose} className={`${button} border border-stone-200`}>Annuler</button><button type="submit" disabled={busy || total <= 0 || !picked.length} className={`${button} bg-[#3b2f55] text-white`}>{busy ? 'Enregistrement…' : `Encaisser ${money(total)}`}</button></div>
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
