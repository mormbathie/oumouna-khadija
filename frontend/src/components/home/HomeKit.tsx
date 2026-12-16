import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Eye, EyeOff, LayoutGrid } from 'lucide-react';
import { t } from '../../i18n/index';
import { useAuth } from '../../auth/AuthContext';
import { navigationVisuals } from '../navigation';
import { shortName, useNavItems } from '../navItems';

// Building blocks of the phone home pages: a coloured band, a white card over it, round
// shortcuts and a statement-like list. Phones only (below 768 px): computers keep their pages.

/** "Bonjour", "Bon après-midi" or "Bonsoir" depending on the time of day. */
export function greeting(date = new Date()) {
  const hour = date.getHours();
  return hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
}

/** "1 enfant", "3 classes"… */
export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('fr-FR')} ${count > 1 ? many : one}`;

export const fcfaShort = (amount: number) => `${Math.round(amount || 0).toLocaleString('fr-FR')} F`;
/** Large amounts in a narrow box: "4,85 M F", "485 k F". */
export const fcfaCompact = (amount: number) => Math.abs(amount) < 100000 ? fcfaShort(amount) : `${new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 2 }).format(amount).replace(/\s?k$/, ' k').replace(/\s?M$/, ' M').replace(/\s?Md$/, ' Md')} F`;

const HIDE_KEY = 'home_hide_amounts';
/** Amounts hidden or shown with the eye, remembered on this phone. */
export function useHiddenAmounts() {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(HIDE_KEY) === 'true'; } catch { return false; } });
  const toggle = () => setHidden(value => { try { localStorage.setItem(HIDE_KEY, String(!value)); } catch { /* optional */ } return !value; });
  return { hidden, toggle, show: (amount: number) => hidden ? '•••••' : fcfaShort(amount), compact: (amount: number) => hidden ? '•••' : fcfaCompact(amount) };
}

export function EyeToggle({ hidden, onToggle }: { hidden: boolean; onToggle: () => void }) {
  return <button type="button" onClick={onToggle} aria-label={hidden ? 'Afficher les montants' : 'Masquer les montants'} aria-pressed={hidden}
    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10 hover:text-white">
    {hidden ? <EyeOff className="h-6 w-6" /> : <Eye className="h-6 w-6" />}
  </button>;
}

/** Coloured band at the top: greeting, a small pill, then a big figure or title. */
export function HomeBand({ pill, label, value, aside, hint, children }: { pill?: React.ReactNode; label?: React.ReactNode; value?: React.ReactNode; aside?: React.ReactNode; hint?: React.ReactNode; children?: React.ReactNode }) {
  const { user } = useAuth();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(timer); }, []);
  return <section className="-mx-4 -mt-4 bg-[linear-gradient(165deg,#30331f_0%,#3d4128_55%,#6b5b26_100%)] px-5 pb-16 pt-3 text-white sm:-mx-7 sm:-mt-7">
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 truncate text-base font-semibold">{greeting(now)}{user?.firstName ? `, ${user.firstName}` : ''}</p>
      {pill && <span className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-bold text-[#30331f] shadow-sm">{pill}</span>}
    </div>
    <div className="mt-5 text-center">
      {label && <p className="text-[11px] font-bold uppercase tracking-[.18em] text-amber-200">{label}</p>}
      {value !== undefined && <div className="mt-1 flex items-center justify-center gap-1"><span className="min-w-0 break-words text-4xl font-black tracking-tight">{value}</span>{aside}</div>}
      {hint && <p className="mx-auto mt-1 max-w-xs text-sm text-white/80">{hint}</p>}
      {children}
    </div>
  </section>;
}

/** White rounded card overlapping the band. */
export function HomeCard({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`relative -mt-12 rounded-3xl bg-white p-4 shadow-[0_10px_30px_-12px_rgba(48,51,31,0.35)] ${className}`}>{children}</section>;
}

/** Figures side by side inside the card. */
export function HomeFigures({ items }: { items: { label: string; value: React.ReactNode; tone?: string }[] }) {
  return <dl className={`grid divide-x divide-stone-100 ${items.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
    {items.map(item => <div key={item.label} className="min-w-0 px-2 text-center">
      <dt className="truncate text-[11px] font-semibold text-stone-500">{item.label}</dt>
      <dd className={`mt-0.5 truncate text-lg font-black ${item.tone || 'text-stone-900'}`}>{item.value}</dd>
    </div>)}
  </dl>;
}

export type Shortcut = { to: string; label?: string; route?: string };
const MAX_SHORTCUTS = 7;

/** Round shortcuts in a 4-column grid: only the allowed modules, 7 at most, then "Plus". */
export function Shortcuts({ items }: { items: Shortcut[] }) {
  const allowed = useNavItems();
  const { user } = useAuth();
  const parent = (user?.roles || []).map(role => role.toUpperCase()).includes('PARENT');
  const shown = items
    .map(item => ({ ...item, nav: allowed.find(nav => nav.to === (item.route || item.to.split('?')[0])) }))
    .filter((item): item is Shortcut & { nav: NonNullable<typeof item.nav> } => Boolean(item.nav))
    .slice(0, MAX_SHORTCUTS);
  const circle = 'flex h-14 w-14 items-center justify-center rounded-full';
  const caption = 'line-clamp-2 w-full break-words text-center text-[12px] font-semibold leading-tight text-stone-700';
  return <nav aria-label="Raccourcis" className="mt-5 grid grid-cols-4 gap-x-2 gap-y-5">
    {shown.map(item => {
      const Icon = item.nav.icon;
      const visual = navigationVisuals[item.nav.to as keyof typeof navigationVisuals];
      return <Link key={item.to} to={item.to} className="flex min-w-0 flex-col items-center gap-1.5 active:scale-95">
        <span className={`${circle} ${visual?.light || 'bg-stone-100 text-stone-700'}`}><Icon className="h-6 w-6" strokeWidth={1.8} /></span>
        <span className={caption}>{item.label || t(shortName(item.nav.to, item.nav.label, parent))}</span>
      </Link>;
    })}
    <button type="button" onClick={() => window.dispatchEvent(new Event('open-mobile-menu'))} className="flex min-w-0 flex-col items-center gap-1.5 active:scale-95">
      <span className={`${circle} bg-stone-100 text-stone-600`}><LayoutGrid className="h-6 w-6" strokeWidth={1.8} /></span>
      <span className={caption}>Plus</span>
    </button>
  </nav>;
}

export type StatementRow = { key: string; title: React.ReactNode; sub?: React.ReactNode; value?: React.ReactNode; valueTone?: string; to?: string; onClick?: () => void };

/** List like a bank statement: coloured title, grey line, value on the right. */
/** List like a bank statement: coloured title, grey line, value on the right. */
export function StatementList({ title, moreTo, rows, empty, loading }: { title: string; moreTo?: string; rows: StatementRow[]; empty?: string; loading?: boolean }) {
  const line = (row: StatementRow) => <>
    <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold text-[#5b4a12]">{row.title}</span>{row.sub && <span className="block truncate text-sm text-stone-500">{row.sub}</span>}</span>
    {row.value !== undefined && <span className={`shrink-0 text-right text-[15px] font-bold ${row.valueTone || 'text-stone-900'}`}>{row.value}</span>}
    {(row.to || row.onClick) && <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-stone-300" />}
  </>;
  const rowClass = 'flex w-full items-center gap-3 border-b border-stone-100 py-3.5 text-left last:border-0';
  return <section className="mt-6">
    <div className="mb-1 flex items-center justify-between gap-3">
      <h2 className="text-base font-bold text-stone-900">{title}</h2>
      {moreTo && <Link to={moreTo} className="text-sm font-semibold text-amber-700">Tout voir</Link>}
    </div>
    <div className="rounded-3xl bg-white px-4 shadow-sm">
      {loading && !rows.length ? <p className="py-6 text-center text-sm text-stone-500">Chargement…</p>
        : !rows.length ? <p className="py-6 text-center text-sm text-stone-500">{empty || 'Rien à afficher.'}</p>
        : rows.map(row => row.to ? <Link key={row.key} to={row.to} className={rowClass}>{line(row)}</Link>
          : row.onClick ? <button key={row.key} type="button" onClick={row.onClick} className={rowClass}>{line(row)}</button>
          : <div key={row.key} className={rowClass}>{line(row)}</div>)}
    </div>
  </section>;
}

/** Page wrapper: room at the bottom so that nothing ends under the tab bar. */
export function HomePage({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-xl pb-24">{children}</div>;
}
