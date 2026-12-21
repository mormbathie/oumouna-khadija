import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, FileCheck2, HandHeart, ReceiptText, Share2, Wallet } from 'lucide-react';
import { registerBackCloser } from '../../live/backButton';
import { receiptsApi } from '../../services/api';
import { fcfaShort } from './HomeKit';
import { useAuth } from '../../auth/AuthContext';
import { GroupedReceiptButtons } from '../GroupedReceiptButtons';
import { t } from '../../i18n';

// Full-screen detail of one payment, APE receipt or cash movement, opened by touching a line of a
// statement-like list: big amount, who and what, actions, then every detail.

const TIME_ZONE = 'Africa/Dakar';
const METHODS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', FREE_MONEY: 'Free Money', BANK_TRANSFER: 'Virement', CHECK: 'Chèque' };
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const methodName = (method?: string) => METHODS[method || ''] || method || '—';
const monthName = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1] || key} ${key.slice(0, 4)}`;
const dateTime = (value: string | Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)).replace(':', 'h');
const dateOnly = (value: string | Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));

export type TransactionDetail = {
  kind: 'payment' | 'ape' | 'expense' | 'income';
  amount: number;
  sign: 1 | -1;
  headline: string;
  cancelled?: boolean;
  rows: [string, string][];
  /** School payment: its receipt can be opened (verification page). */
  paymentId?: string;
  /** School payment settled with others (selection, family, several months, year): its grouped receipt. */
  batchId?: string | null;
};

/** School payment (dashboard "recent payments" or payment history line). */
export function paymentDetail(payment: any): TransactionDetail {
  const student = payment.invoice?.student;
  const name = student ? `${student.firstName} ${student.lastName}` : '';
  const refunded = Number(payment.refunded || 0);
  const status = payment.cancelledAt ? `Annulé${payment.cancellationReason ? ` — ${payment.cancellationReason}` : ''}` : refunded > 0 ? `Effectué · remboursé ${fcfaShort(refunded)}` : 'Effectué';
  const rows: [string, string][] = [
    ['Montant reçu', fcfaShort(payment.amount)],
    ['Statut', status],
    ['Moyen de paiement', methodName(payment.paymentMethod)],
    ['Date et heure', dateTime(payment.paymentDate)],
    ['Élève', name ? `${name}${student.matricule ? ` (${student.matricule})` : ''}` : '—'],
    ['Objet', payment.invoice?.title || '—'],
  ];
  if (payment.invoice?.invoiceNumber) rows.push(['Facture', payment.invoice.invoiceNumber]);
  rows.push(['N° de reçu', payment.paymentNumber]);
  if (payment.reference) rows.push(['Référence', payment.reference]);
  if (payment.receivedBy) rows.push(['Encaissé par', payment.receivedBy]);
  if (payment.cancelledAt && payment.cancelledByName) rows.push(['Annulé par', payment.cancelledByName]);
  if (payment.notes) rows.push(['Note', payment.notes]);
  return { kind: 'payment', amount: payment.amount, sign: 1, headline: name ? `Reçu pour ${name}` : 'Paiement reçu', cancelled: Boolean(payment.cancelledAt), rows, paymentId: payment.id, batchId: payment.batchId || null };
}

/** APE receipt (several lines of the same receipt grouped) or APE cash movement. */
export function apeReceiptDetail(receipt: { number: string; title: string; paidOn: string; at: string; method: string; actor?: string; amount: number; months: Set<string> | string[]; children: string[]; cancelled: boolean; reason?: string; note?: string }): TransactionDetail {
  const rows: [string, string][] = [
    ['Montant reçu', fcfaShort(receipt.amount)],
    ['Statut', receipt.cancelled ? `Annulé${receipt.reason ? ` — ${receipt.reason}` : ''}` : 'Effectué'],
    ['Moyen de paiement', methodName(receipt.method)],
    ['Date du paiement', dateOnly(receipt.paidOn)],
    ['Enregistré le', dateTime(receipt.at)],
    ['Famille', receipt.title],
    ['Pour', receipt.children.length ? receipt.children.join(', ') : '—'],
    ['Mois payés', [...receipt.months].sort().map(monthName).join(', ') || '—'],
    ['N° de reçu', receipt.number],
  ];
  if (receipt.actor) rows.push(['Encaissé par', receipt.actor]);
  if (receipt.note) rows.push(['Note', receipt.note]);
  return { kind: 'ape', amount: receipt.amount, sign: 1, headline: `Reçu de ${receipt.title}`, cancelled: receipt.cancelled, rows };
}

export function apeEntryDetail(entry: any): TransactionDetail {
  const out = entry.direction === 'OUT';
  const rows: [string, string][] = [
    [out ? 'Montant dépensé' : 'Montant reçu', fcfaShort(entry.amount)],
    ['Statut', entry.cancelledAt ? `Annulé${entry.cancellationReason ? ` — ${entry.cancellationReason}` : ''}` : 'Effectué'],
    ['Type', out ? 'Dépense de l’APE' : 'Autre entrée de l’APE'],
    ['Moyen de paiement', methodName(entry.paymentMethod)],
    ['Date', dateOnly(entry.date)],
  ];
  if (entry.createdAt) rows.push(['Enregistré le', dateTime(entry.createdAt)]);
  if (entry.number) rows.push(['N°', entry.number]);
  if (entry.actorName) rows.push(['Enregistré par', entry.actorName]);
  if (entry.note) rows.push(['Note', entry.note]);
  return { kind: out ? 'expense' : 'income', amount: entry.amount, sign: out ? -1 : 1, headline: entry.label, cancelled: Boolean(entry.cancelledAt), rows };
}

const ICONS = { payment: ReceiptText, ape: HandHeart, expense: Wallet, income: Wallet };
const TONES = { payment: 'bg-amber-50 text-amber-700', ape: 'bg-violet-50 text-violet-700', expense: 'bg-rose-50 text-rose-700', income: 'bg-emerald-50 text-emerald-700' };

export function TransactionSheet({ detail, onClose }: { detail: TransactionDetail | null; onClose: () => void }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // The grouped receipt is for the school office (the server allows it to admin, director and accountant).
  const { user } = useAuth();
  const office = (user?.roles || []).some(role => ['ADMIN', 'DIRECTEUR', 'COMPTABLE'].includes(role.toUpperCase()));
  useEffect(() => (detail ? registerBackCloser('transaction-sheet', onClose) : undefined), [detail, onClose]);
  useEffect(() => { setMessage(''); }, [detail]);
  if (!detail) return null;
  const Icon = ICONS[detail.kind];
  const amount = `${detail.sign < 0 ? '−' : ''}${fcfaShort(detail.amount)}`;
  const text = [`${detail.headline} : ${amount}`, ...detail.rows.slice(1).map(([label, value]) => `${label} : ${value}`)].join('\n');
  const share = async () => {
    setMessage('');
    try {
      if (navigator.share) { await navigator.share({ title: detail.headline, text }); return; }
      await navigator.clipboard.writeText(text); setMessage('Détails copiés : collez-les dans WhatsApp ou un SMS.');
    } catch (error: any) { if (error?.name !== 'AbortError') setMessage('Partage impossible sur cet appareil.'); }
  };
  const receipt = async () => {
    if (!detail.paymentId) return;
    setBusy(true); setMessage('');
    try { const seal = await receiptsApi.seal(detail.paymentId); onClose(); navigate(seal.path); }
    catch (error: any) { setMessage(error.response?.data?.message || 'Reçu indisponible.'); }
    finally { setBusy(false); }
  };
  const action = 'flex min-w-0 flex-1 flex-col items-center gap-2 py-1 text-sm font-semibold text-stone-800 disabled:opacity-50';
  return <div data-back-layer="transaction-sheet" role="dialog" aria-modal="true" aria-label={detail.headline}
    className="fixed inset-0 z-[90] overflow-y-auto bg-stone-100 px-4 pb-10 pt-[calc(0.75rem+env(safe-area-inset-top))]">
    <div className="mx-auto max-w-xl">
      <button type="button" onClick={onClose} aria-label="Retour" className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-stone-800 hover:bg-white"><ChevronLeft className="h-7 w-7" /></button>
      <div className="mt-2 flex flex-col items-center text-center">
        <span className={`flex h-16 w-16 items-center justify-center rounded-2xl shadow-sm ring-1 ring-white ${TONES[detail.kind]}`}><Icon className="h-8 w-8" /></span>
        <p className={`mt-4 break-words text-4xl font-black tracking-tight ${detail.cancelled ? 'text-stone-400 line-through' : 'text-stone-900'}`}>{amount}</p>
        <p className="mt-1 max-w-full break-words text-base text-stone-700">{detail.headline}</p>
      </div>
      <div className="mt-5 flex rounded-3xl bg-white p-4 shadow-sm">
        {detail.paymentId && <button type="button" onClick={() => void receipt()} disabled={busy} className={action}>
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-600 text-white"><FileCheck2 className="h-6 w-6" /></span><span className="text-amber-800">{busy ? 'Ouverture…' : 'Voir le reçu'}</span>
        </button>}
        <button type="button" onClick={() => void share()} className={action}>
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-stone-100 text-stone-700"><Share2 className="h-6 w-6" /></span>Partager
        </button>
      </div>
      {detail.batchId && !detail.cancelled && office && <div className="mt-3 rounded-3xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="mb-2 text-sm font-semibold text-emerald-800">{t('Ce paiement fait partie d’un règlement groupé :')}</p>
        <GroupedReceiptButtons batchId={detail.batchId} />
      </div>}
      {message && <p role="status" className="mt-3 rounded-2xl bg-amber-50 p-3 text-center text-sm text-amber-900">{message}</p>}
      <dl className="mt-4 rounded-3xl bg-white px-5 py-2 shadow-sm">
        {detail.rows.map(([label, value]) => <div key={label} className="flex items-start justify-between gap-4 border-b border-stone-100 py-3 last:border-0">
          <dt className="shrink-0 text-[15px] text-stone-800">{label}</dt>
          <dd className={`min-w-0 break-words text-right text-[15px] ${label === 'Statut' ? (detail.cancelled ? 'font-semibold text-rose-700' : 'font-semibold text-emerald-700') : 'text-stone-500'}`}>{label === 'Statut' && !detail.cancelled ? `✓ ${value}` : value}</dd>
        </div>)}
      </dl>
    </div>
  </div>;
}

export type ApeMovement = { key: string; date: string; at: string; title: string; method: string; months: string[]; kindLabel?: string; actor?: string; amount: number; sign: 1 | -1; cancelled: boolean; detail: TransactionDetail };

/**
 * APE cash, newest first: one line per receipt (its lines, numbered "APE-2026-XXXXXX-1", "-2"…,
 * cover several children and months) plus the other entries and the expenses.
 */
export function apeMovements(data: any): ApeMovement[] {
  const receipts = new Map<string, any>();
  for (const row of data?.contributions || []) {
    const number = String(row.number).replace(/^(APE-\d{4}-[0-9A-F]+)-\d+$/i, '$1');
    const receipt = receipts.get(number) || { number, paidOn: row.paidOn, at: row.createdAt || row.paidOn, title: row.parentName, method: row.paymentMethod, actor: row.actorName, amount: 0, months: new Set<string>(), children: [] as string[], cancelled: true, reason: row.cancellationReason, note: row.note };
    receipt.amount += row.amount;
    if (row.month) receipt.months.add(row.month);
    const who = row.studentName || 'Caisse de l’APE';
    if (!receipt.children.includes(who)) receipt.children.push(who);
    if (!row.cancelledAt) receipt.cancelled = false;
    receipts.set(number, receipt);
  }
  return [
    ...[...receipts.values()].map(r => ({ key: `c-${r.number}`, date: r.paidOn, at: r.at, title: r.title, method: r.method, months: [...r.months as Set<string>].sort(), actor: r.actor, amount: r.amount, sign: 1 as const, cancelled: r.cancelled, detail: apeReceiptDetail(r) })),
    ...(data?.entries || []).map((entry: any) => ({ key: `e-${entry.id}`, date: entry.date, at: entry.createdAt || entry.date, title: entry.label, method: entry.paymentMethod, months: [], kindLabel: entry.direction === 'OUT' ? 'Dépense' : 'Autre entrée', actor: entry.actorName, amount: entry.amount, sign: entry.direction === 'OUT' ? -1 as const : 1 as const, cancelled: Boolean(entry.cancelledAt), detail: apeEntryDetail(entry) })),
  ].sort((a, b) => `${String(b.date).slice(0, 10)}|${b.at}`.localeCompare(`${String(a.date).slice(0, 10)}|${a.at}`));
}
