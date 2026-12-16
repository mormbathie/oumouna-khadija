import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { apeApi, financesApi } from '../services/api';
import { useLiveReload } from '../live/LiveContext';
import { EyeToggle, fcfaShort, useHiddenAmounts } from '../components/home/HomeKit';
import { TransactionSheet, apeMovements, paymentDetail } from '../components/home/TransactionSheet';
import type { TransactionDetail } from '../components/home/TransactionSheet';
import { ChevronRight } from 'lucide-react';

// Statement-like histories opened by "Tout voir" on the phone home pages: school payments
// (administration, accounting) and the parents' association cash (APE).

const TIME_ZONE = 'Africa/Dakar';
const PAGE = 30;
const dayKey = (value: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
const hm = (value: string) => { const [h, m] = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)).split(':'); return `${Number(h)}h${m}`; };
const methodLabel: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', FREE_MONEY: 'Free Money', BANK_TRANSFER: 'Virement', CHECK: 'Chèque' };
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthShort = (key: string) => `${MONTHS_SHORT[Number(key.slice(5, 7)) - 1] || key} ${key.slice(2, 4)}`;
function dayTitle(key: string) {
  const today = dayKey(new Date());
  if (key === today) return 'Aujourd’hui';
  if (key === dayKey(new Date(Date.now() - 86400000))) return 'Hier';
  const label = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long', ...(key.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) }).format(new Date(`${key}T12:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

type Line = { id: string; day: string; title: string; sub: string; amount: number; sign: 1 | -1; cancelled?: boolean; note?: string; detail: TransactionDetail };

/** Lines grouped by day, with the day's total, and the next ones loading while scrolling down. */
function Statement({ title, back, lines, hasMore, loading, error, onMore, empty }: { title: string; back: string; lines: Line[]; hasMore: boolean; loading: boolean; error: string; onMore: () => void; empty: string }) {
  const amounts = useHiddenAmounts();
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const closeDetail = useCallback(() => setDetail(null), []);
  const sentinel = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || error) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) more.current(); }, { rootMargin: '400px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, error, lines.length]);
  const groups: { key: string; lines: Line[] }[] = [];
  for (const line of lines) {
    const last = groups.at(-1);
    if (last?.key === line.day) last.lines.push(line); else groups.push({ key: line.day, lines: [line] });
  }
  const total = (rows: Line[]) => rows.filter(row => !row.cancelled).reduce((sum, row) => sum + row.sign * row.amount, 0);
  return <div className="mx-auto max-w-xl pb-24">
    <div className="mb-4 flex items-center gap-2">
      <Link to={back} aria-label="Retour" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-stone-700 shadow-sm"><ArrowLeft className="h-5 w-5" /></Link>
      <h1 className="min-w-0 flex-1 truncate text-xl font-bold text-stone-900">{title}</h1>
      <span className="rounded-full bg-[#30331f]"><EyeToggle hidden={amounts.hidden} onToggle={amounts.toggle} /></span>
    </div>
    {groups.map(group => <section key={group.key} className="mb-5">
      <div className="mb-1 flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-sm font-bold text-stone-700">{dayTitle(group.key)}</h2>
        <span className="text-xs font-semibold text-stone-500">{amounts.hidden ? '•••••' : fcfaShort(total(group.lines))}</span>
      </div>
      <div className="rounded-3xl bg-white px-4 shadow-sm">
        {group.lines.map(line => <button type="button" key={line.id} onClick={() => setDetail(line.detail)} className="flex w-full items-center gap-3 border-b border-stone-100 py-3.5 text-left last:border-0 active:bg-stone-50">
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-[15px] font-semibold ${line.cancelled ? 'text-stone-400 line-through' : 'text-[#5b4a12]'}`}>{line.title}</span>
            <span className="block truncate text-sm text-stone-500">{line.sub}</span>
            {(line.cancelled || line.note) && <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${line.cancelled ? 'bg-stone-100 text-stone-500' : 'bg-rose-50 text-rose-700'}`}>{line.cancelled ? 'Annulé' : amounts.hidden ? 'Remboursé' : line.note}</span>}
          </span>
          <span className={`shrink-0 text-right text-[15px] font-bold ${line.cancelled ? 'text-stone-400 line-through' : line.sign < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{amounts.hidden ? '•••••' : `${line.sign < 0 ? '−' : '+'}${fcfaShort(line.amount)}`}</span>
          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-stone-300" />
        </button>)}
      </div>
    </section>)}
    {error && <div role="alert" className="rounded-2xl bg-rose-50 p-4 text-center text-sm text-rose-800">{error}<button type="button" onClick={onMore} className="mt-2 block w-full font-semibold underline">Réessayer</button></div>}
    {!error && !loading && !lines.length && <p className="rounded-3xl bg-white p-8 text-center text-sm text-stone-500 shadow-sm">{empty}</p>}
    <div ref={sentinel} aria-hidden="true" className="h-1" />
    {loading && <p className="py-4 text-center text-sm text-stone-500">Chargement…</p>}
    {!loading && hasMore && lines.length > 0 && !error && <button type="button" onClick={onMore} className="mt-2 w-full rounded-2xl border border-[#d9cba3] bg-white py-3 text-sm font-semibold text-[#30331f]">Voir plus</button>}
    {!hasMore && lines.length > 0 && <p className="py-4 text-center text-xs text-stone-400">C’est le début de l’historique.</p>}
    <TransactionSheet detail={detail} onClose={closeDetail} />
  </div>;
}

/** All school payments, newest first, 30 at a time. */
export function PaymentHistoryPage() {
  const [items, setItems] = useState<any[]>([]);
  const [nextSkip, setNextSkip] = useState<number | null>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const state = useRef({ nextSkip, count: 0 });
  state.current = { nextSkip, count: items.length };
  const loadMore = useCallback(async () => {
    const skip = state.current.nextSkip;
    if (busy.current || skip === null) return;
    busy.current = true; setLoading(true); setError('');
    try {
      const page = await financesApi.paymentHistory(skip, PAGE);
      setItems(current => { const seen = new Set(current.map(row => row.id)); return [...current, ...page.items.filter((row: any) => !seen.has(row.id))]; });
      setNextSkip(page.nextSkip);
    } catch (e: any) { setError(e.response?.data?.message || 'Historique indisponible. Vérifiez la connexion.'); }
    finally { busy.current = false; setLoading(false); }
  }, []);
  useEffect(() => { void loadMore(); }, [loadMore]);
  // A payment recorded elsewhere appears at the top without reloading the page.
  useLiveReload(() => {
    const shown = Math.min(Math.max(state.current.count, PAGE), 100);
    financesApi.paymentHistory(0, shown).then(page => setItems(current => {
      const fresh = new Set(page.items.map((row: any) => row.id));
      return [...page.items, ...current.slice(shown).filter(row => !fresh.has(row.id))];
    })).catch(() => undefined);
  });
  const lines: Line[] = items.map(row => {
    const student = row.invoice?.student;
    return { id: row.id, day: dayKey(row.paymentDate), title: student ? `${student.firstName} ${student.lastName}` : row.paymentNumber,
      sub: `${hm(row.paymentDate)} · ${methodLabel[row.paymentMethod] || row.paymentMethod}${row.invoice?.title ? ` · ${row.invoice.title}` : ''}`,
      amount: row.amount, sign: 1, cancelled: Boolean(row.cancelledAt), note: row.refunded > 0 ? `Remboursé : ${fcfaShort(row.refunded)}` : undefined, detail: paymentDetail(row) };
  });
  return <Statement title="Historique des paiements" back="/" lines={lines} hasMore={nextSkip !== null} loading={loading} error={error} onMore={() => void loadMore()} empty="Aucun paiement pour le moment." />;
}

/** Parents' association: every receipt (one line per receipt) and cash movement of the year. */
export function ApeHistoryPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(PAGE);
  const load = () => apeApi.summary().then(value => { setData(value); setError(''); }).catch(e => setError(e.response?.data?.message || 'Historique indisponible. Vérifiez la connexion.'));
  useEffect(() => { void load(); }, []);
  useLiveReload(() => load());
  const all: Line[] = apeMovements(data).map(m => ({ id: m.key, day: dayKey(m.date), title: m.title,
    sub: `${hm(m.at)} · ${m.kindLabel ? `${m.kindLabel} · ` : ''}${methodLabel[m.method] || m.method || ''}${m.months.length ? ` · ${m.months.map(monthShort).join(', ')}` : ''}${m.actor ? ` · par ${m.actor}` : ''}`,
    amount: m.amount, sign: m.sign, cancelled: m.cancelled, detail: m.detail }));
  return <Statement title="Historique APE" back="/" lines={all.slice(0, shown)} hasMore={shown < all.length} loading={!data && !error} error={error}
    onMore={() => data ? setShown(value => value + PAGE) : void load()} empty="Aucun encaissement pour le moment." />;
}
