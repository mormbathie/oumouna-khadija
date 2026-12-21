import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, Download, Printer, Users, X } from 'lucide-react';
import { financesApi } from '../services/api';
import { downloadGroupedDocument, printGroupedDocument, type GroupedDocument } from '../utils/groupedPrint';

const money = (value: number) => `${new Intl.NumberFormat('fr-FR').format(Number(value) || 0)} F`;
const METHODS = [['CASH', 'Espèces'], ['WAVE', 'Wave'], ['ORANGE_MONEY', 'Orange Money'], ['BANK_TRANSFER', 'Virement'], ['CHECK', 'Chèque']];
const error = (e: any) => e?.response?.data?.message || e?.message || 'Une erreur est survenue.';

const receiptDocument = (receipt: any): GroupedDocument => ({
  kind: 'receipt', reference: receipt.reference, date: receipt.paymentDate, academicYear: receipt.academicYear, payer: receipt.payer,
  paymentMethod: receipt.paymentMethod, paymentReference: receipt.paymentReference, receivedBy: receipt.receivedBy, lines: receipt.lines, total: receipt.total,
});

/** Family billing: every child's unpaid invoices, one payment and one receipt; or several months / a whole year for one child. */
export function FamilyBillingModal({ parentId, onClose }: { parentId: string; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [method, setMethod] = useState('CASH');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [yearPreview, setYearPreview] = useState<any>(null);
  // Number of months to pay (the first ones still due); null = the whole year.
  const [monthCount, setMonthCount] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const family = await financesApi.family(parentId);
      setData(family);
      setSelected(family.children.flatMap((child: any) => child.invoices.map((invoice: any) => invoice.id)));
    } catch (e) { setMessage(error(e)); }
  }, [parentId]);
  useEffect(() => { void load(); }, [load]);

  const invoices = useMemo(() => (data?.children || []).flatMap((child: any) => child.invoices.map((invoice: any) => ({ ...invoice, child }))), [data]);
  const chosen = invoices.filter((invoice: any) => selected.includes(invoice.id));
  const total = chosen.reduce((sum: number, invoice: any) => sum + invoice.balance, 0);
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);

  const statement: GroupedDocument | null = data && chosen.length ? {
    kind: 'statement', reference: `FF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${parentId.slice(0, 4).toUpperCase()}`, date: new Date(),
    academicYear: data.academicYear?.name, payer: data.parent, total,
    lines: chosen.map((invoice: any) => ({ amount: invoice.balance, title: invoice.title, type: invoice.type, billingMonth: invoice.billingMonth, invoiceNumber: invoice.invoiceNumber,
      student: { firstName: invoice.child.firstName, lastName: invoice.child.lastName, classroom: invoice.child.classroom } })),
  } : null;

  const payFamily = async () => {
    if (!chosen.length || busy) return;
    if (!window.confirm(`Encaisser ${money(total)} pour ${chosen.length} facture(s) de la famille ?`)) return;
    setBusy(true); setMessage('');
    try {
      const result = await financesApi.payFamily(parentId, { invoices: chosen.map((invoice: any) => ({ id: invoice.id, balance: invoice.balance })), paymentMethod: method, reference: reference || undefined });
      setReceipt(result.receipt); await load();
    } catch (e) { setMessage(error(e)); await load(); }
    finally { setBusy(false); }
  };

  const previewYear = async (child: any) => {
    setBusy(true); setMessage('');
    try { setYearPreview({ child, ...(await financesApi.payYear(child.id, { preview: true })) }); setMonthCount(null); }
    catch (e) { setMessage(error(e)); }
    finally { setBusy(false); }
  };

  const payYear = async () => {
    if (!yearPreview || busy) return;
    setBusy(true); setMessage('');
    try {
      const result = await financesApi.payYear(yearPreview.child.id, { paymentMethod: method, reference: reference || undefined, ...(monthCount ? { months: monthCount } : {}) });
      setYearPreview(null); setReceipt(result.receipt); await load();
    } catch (e) { setMessage(error(e)); }
    finally { setBusy(false); }
  };

  return <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-900/50 p-3">
    <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-100 p-4">
        <div className="flex items-center gap-2"><Users className="h-5 w-5 text-amber-700" /><div><h3 className="font-bold text-slate-900">Facture famille</h3>
          {data && <p className="text-xs text-slate-500">{data.parent.firstName} {data.parent.lastName} · {data.parent.phone} · {data.academicYear?.name || ''}</p>}</div></div>
        <button onClick={onClose} aria-label="Fermer" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {message && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{message}</p>}
        {receipt && <div role="status" className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="font-semibold text-emerald-900">Paiement enregistré : {money(receipt.total)} · reçu {receipt.reference}</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => printGroupedDocument(receiptDocument(receipt))} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white"><Printer className="h-3.5 w-3.5" />Imprimer le reçu</button>
            <button onClick={() => void downloadGroupedDocument(receiptDocument(receipt)).catch(() => setMessage('Le PDF n’a pas pu être créé.'))} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"><Download className="h-3.5 w-3.5" />Télécharger le PDF</button>
          </div>
        </div>}
        {!data ? <p className="text-sm text-slate-500">Chargement…</p> : data.children.length === 0 ? <p className="text-sm text-slate-500">Aucun enfant inscrit pour ce parent.</p> : data.children.map((child: any) => <section key={child.id} className="rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="font-semibold text-slate-800">{child.firstName} {child.lastName}</p><p className="text-xs text-slate-500">{child.classroom || 'Sans classe'} · reste à payer {money(child.balance)}</p></div>
            {child.year && <button disabled={busy} onClick={() => void previewYear(child)} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-800 disabled:opacity-50"><CalendarCheck className="h-3.5 w-3.5" />Payer plusieurs mois / l’année</button>}
          </div>
          {child.invoices.length === 0 ? <p className="mt-2 text-xs text-emerald-700">Aucune facture impayée.</p> : <ul className="mt-2 divide-y divide-slate-100">
            {child.invoices.map((invoice: any) => <li key={invoice.id}><label className="flex min-h-10 items-center gap-3 py-1.5 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-amber-600" checked={selected.includes(invoice.id)} onChange={() => toggle(invoice.id)} />
              <span className="flex-1">{invoice.title}</span><strong className="whitespace-nowrap">{money(invoice.balance)}</strong></label></li>)}
          </ul>}
        </section>)}

        {yearPreview && (() => {
          const months: any[] = yearPreview.months || [];
          const picked = monthCount ? months.slice(0, monthCount) : [];
          const total = monthCount ? picked.reduce((sum, row) => sum + row.amount, 0) : yearPreview.total;
          const chip = (active: boolean) => `min-w-11 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${active ? 'bg-amber-700 text-white' : 'border border-amber-300 bg-white text-amber-900 hover:bg-amber-100'}`;
          return <section className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
            <h4 className="font-bold text-amber-900">Scolarité de {yearPreview.child.firstName} {yearPreview.child.lastName} : combien de mois ?</h4>
            {months.length > 0 && <div className="flex flex-wrap gap-1.5">
              {months.map((_, index) => <button key={index} type="button" onClick={() => setMonthCount(index + 1)} className={chip(monthCount === index + 1)}>{index + 1} mois</button>)}
              <button type="button" onClick={() => setMonthCount(null)} className={chip(monthCount === null)}>Toute l’année</button>
            </div>}
            {monthCount ? <p className="text-sm">{picked.length > 1 ? `De ${picked[0].label} à ${picked.at(-1).label}` : picked[0]?.label} : {picked.map(row => `${row.label} ${money(row.amount)}${row.billed ? '' : ' (créée maintenant)'}`).join(', ')}</p> : <>
              {yearPreview.open.length > 0 && <p className="text-sm">Déjà facturé et non payé : {yearPreview.open.map((invoice: any) => `${invoice.title} (${money(invoice.balance)})`).join(', ')}</p>}
              {yearPreview.toCreate.length > 0 && <p className="text-sm">Mensualités créées maintenant : {yearPreview.toCreate.map((row: any) => row.label).join(', ')} — {money(yearPreview.toCreate[0].amount)} par mois</p>}
            </>}
            <p className="text-lg font-bold text-amber-900">Total : {money(total)}</p>
            <div className="flex flex-wrap gap-2"><button disabled={busy || total <= 0} onClick={() => void payYear()} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Enregistrement…' : `Encaisser ${money(total)}`}</button>
              <button onClick={() => setYearPreview(null)} className="rounded-lg border px-4 py-2 text-sm">Annuler</button></div>
          </section>;
        })()}
      </div>
      {data && <div className="space-y-3 border-t border-slate-100 bg-slate-50 p-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs font-medium text-slate-700">Mode de paiement<select value={method} onChange={e => setMethod(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm">{METHODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-xs font-medium text-slate-700">Référence (Wave, chèque…)<input value={reference} onChange={e => setReference(e.target.value)} maxLength={200} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm" /></label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">Sélection : <strong>{chosen.length}</strong> facture(s) · <strong className="text-lg">{money(total)}</strong></p>
          <div className="flex flex-wrap gap-2">
            <button disabled={!statement} onClick={() => statement && printGroupedDocument(statement)} className="inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50"><Printer className="h-3.5 w-3.5" />Facture famille</button>
            <button disabled={!statement} onClick={() => statement && void downloadGroupedDocument(statement).catch(() => setMessage('Le PDF n’a pas pu être créé.'))} className="inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50"><Download className="h-3.5 w-3.5" />PDF</button>
            <button disabled={busy || !chosen.length} onClick={() => void payFamily()} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Enregistrement…' : 'Encaisser la sélection'}</button>
          </div>
        </div>
      </div>}
    </div>
  </div>;
}
