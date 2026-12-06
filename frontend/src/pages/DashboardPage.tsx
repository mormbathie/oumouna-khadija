import { t, locale } from "../i18n/index";
import { useLiveReload } from '../live/LiveContext';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowDownRight, ArrowUpRight, BedDouble, CalendarCheck, CreditCard, ReceiptText, UserPlus, Users, Wallet } from 'lucide-react';
import { dashboardApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { useFeatures } from '../auth/FeaturesContext';
import { HadithCard, PrayerBand, VerseCard, useIslamicToday } from '../components/islamic/IslamicWidgets';
import { CollectionCalendar, Donut, MonthlyAreaChart, RingMeter, SERIES, Sparkline, fcfa, monthLabel } from '../components/dashboard/DashboardCharts';

const card = 'rounded-2xl border border-[#e8e0cb] bg-white p-5 shadow-[0_1px_2px_rgba(48,51,31,0.04),0_8px_24px_-12px_rgba(48,51,31,0.12)]';

function StatTile({ label, value, icon: Icon, children, trend }: { label: string; value: React.ReactNode; icon: React.ElementType; children?: React.ReactNode; trend?: React.ReactNode }) {
  return <div className={`${card} flex flex-col justify-between gap-3`}>
    <div className="flex items-center gap-2 text-xs font-medium text-stone-500">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#f5efdd] text-[#8a6a14]"><Icon className="h-4 w-4" /></span>{label}
    </div>
    <div className="whitespace-nowrap text-[1.6rem] font-semibold leading-tight tracking-tight text-stone-900">{value}</div>
    <div className="flex min-h-8 items-end justify-between gap-3">
      <div className="min-w-0 text-xs text-stone-500">{children}</div>
      {trend}
    </div>
  </div>;
}

export const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState({ mode: 'today', start: new Date().toISOString().slice(0, 10), end: new Date().toISOString().slice(0, 10) });
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true; setLoading(true); setError('');
    dashboardApi.getSummary(filter)
      .then(res => { if (active) { setData(res); setLoading(false); } })
      .catch(err => { if (active) { setError(err.response?.data?.message || t('Unable to load dashboard')); setLoading(false); } });
    return () => { active = false; };
  }, [filter.mode, filter.start, filter.end]);
  const { isEnabled } = useFeatures();
  const islamicOn = isEnabled('islamicLife');
  const { data: islamic } = useIslamicToday(islamicOn);
  useEffect(() => { dashboardApi.getOverview().then(setOverview).catch(() => setOverview(null)); }, []);
  // Figures follow what the others record (checked every 5 seconds), without the loading screen.
  useLiveReload(() => { dashboardApi.getSummary(filter).then(setData).catch(() => undefined); dashboardApi.getOverview().then(setOverview).catch(() => undefined); });

  if (loading && !data) return <div className="flex h-64 items-center justify-center"><div className="h-10 w-10 animate-spin rounded-full border-b-2 border-amber-600" /></div>;

  const counts = data?.counts || {};
  const finances = data?.finances || {};
  const classes = data?.classesDistribution || [];
  const recentPayments = data?.recentPayments || [];
  const monthly: { month: string; amount: number }[] = overview?.monthly || [];
  const thisMonth = monthly.at(-1)?.amount ?? 0;
  const lastMonth = monthly.at(-2)?.amount ?? null;
  const delta = lastMonth ? Math.round(((thisMonth - lastMonth) / Math.abs(lastMonth)) * 1000) / 10 : null;
  const regime = overview?.regime || { preschool: 0, elementary: 0, boarders: 0 };
  const roll = overview?.attendanceToday;
  const followUps = overview?.followUps || {};
  const topBalances = overview?.topBalances || [];
  const today = new Date();
  const dateLabel = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(today);
  const hour = today.getHours();

  return (
    <div className="space-y-5">
      {/* Greeting and shortcuts */}
      <section className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-medium capitalize text-[#8a6a14]">{dateLabel}{islamicOn && islamic ? ` · ${islamic.hijri.label}` : ''} · Année {data?.academicYear}</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#30331f] md:text-4xl">{hour < 18 ? 'Bonjour' : 'Bonsoir'}{user?.firstName ? ` ${user.firstName}` : ''} !</h1>
          <p className="mt-1 text-sm text-stone-600">Voici l’essentiel de l’Institut Oumouna Khadija aujourd’hui.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/students" className="inline-flex items-center gap-2 rounded-xl bg-[#30331f] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#3d4128]"><UserPlus className="h-4 w-4" />Nouvelle inscription</Link>
          <Link to="/finances" className="inline-flex items-center gap-2 rounded-xl border border-[#d9cba3] bg-white px-4 py-2.5 text-sm font-semibold text-[#30331f] hover:bg-[#fbf7ec]"><Wallet className="h-4 w-4" />Encaisser</Link>
          <Link to="/attendance" className="inline-flex items-center gap-2 rounded-xl border border-[#d9cba3] bg-white px-4 py-2.5 text-sm font-semibold text-[#30331f] hover:bg-[#fbf7ec]"><CalendarCheck className="h-4 w-4" />Faire l’appel</Link>
        </div>
      </section>

      {islamicOn && islamic && <PrayerBand data={islamic} />}

      {/* Stat tiles */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Encaissé ce mois" icon={CreditCard} value={fcfa(thisMonth)}
          trend={<Sparkline values={monthly.map(m => m.amount)} label="Encaissements des derniers mois" />}>
          {delta === null ? 'Premier mois de l’année' : <span className="inline-flex flex-wrap items-center gap-1">
            <span className={`inline-flex shrink-0 whitespace-nowrap items-center gap-0.5 rounded-md px-1.5 py-0.5 font-semibold ${delta >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{delta >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}{Math.abs(delta).toLocaleString('fr-FR')} %</span>
            vs {lastMonth !== null && monthly.length > 1 ? monthLabel(monthly[monthly.length - 2].month, true) : ''}</span>}
        </StatTile>
        <StatTile label="Élèves actifs" icon={Users} value={(counts.totalStudents || 0).toLocaleString(locale())}>
          {counts.maleStudents || 0} garçons · {counts.femaleStudents || 0} filles · {regime.boarders} internes
        </StatTile>
        <StatTile label="Reste à recouvrer" icon={AlertCircle} value={fcfa(finances.totalBalance || 0)}>
          {finances.unpaidInvoicesCount || 0} factures impayées{followUps.overdueInvoices ? ` · ${followUps.overdueInvoices} échues` : ''}
        </StatTile>
        <StatTile label="Taux de recouvrement" icon={ReceiptText} value={`${(finances.recoveryRate || 0).toLocaleString(locale())} %`}
          trend={<RingMeter value={finances.recoveryRate || 0} label="Taux de recouvrement" size={44} />}>
          {fcfa(finances.totalCollected || 0)} encaissés sur l’année
        </StatTile>
      </section>

      {/* Monthly trend + regime split */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className={`${card} lg:col-span-2`}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div><h2 className="font-semibold text-stone-900">Encaissements nets par mois</h2><p className="text-xs text-stone-500">Paiements reçus, remboursements déduits — depuis la rentrée</p></div>
            <span className="rounded-lg bg-[#f5efdd] px-2.5 py-1 text-xs font-semibold text-[#6b5b26]">{fcfa(monthly.reduce((s, m) => s + m.amount, 0))}</span>
          </div>
          <MonthlyAreaChart data={monthly} />
        </div>
        <div className={card}>
          <h2 className="font-semibold text-stone-900">Répartition des élèves</h2>
          <p className="mb-4 text-xs text-stone-500">Élèves inscrits cette année, par régime</p>
          <Donut centerLabel="Inscrits" parts={[
            { label: 'Préscolaire (externes)', value: regime.preschool, color: SERIES.gold },
            { label: 'Élémentaire (externes)', value: regime.elementary, color: SERIES.blue },
            { label: 'Internat', value: regime.boarders, color: SERIES.olive },
          ]} />
        </div>
      </section>

      {/* Recent payments, follow-ups, calendar */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className={card}>
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-stone-900">Derniers encaissements</h2><Link to="/finances" className="text-xs font-semibold text-[#8a6a14] hover:underline">Tout voir</Link></div>
          {recentPayments.length === 0 ? <p className="py-8 text-center text-xs text-stone-400">Aucun encaissement récent</p> :
            <ul className="space-y-2">{recentPayments.map((p: any) => <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-stone-100 bg-[#fcfaf4] p-3">
              <div className="min-w-0"><p className="truncate text-sm font-medium text-stone-800">{p.invoice?.student ? `${p.invoice.student.firstName} ${p.invoice.student.lastName}` : 'Élève'}</p>
                <p className="truncate text-[11px] text-stone-500">{p.invoice?.title || p.paymentNumber} · {p.paymentMethod}</p></div>
              <div className="shrink-0 text-right"><p className="text-sm font-semibold text-stone-900">+{Math.round(p.amount).toLocaleString('fr-FR')} F</p><p className="text-[11px] text-stone-400">{new Date(p.paymentDate).toLocaleDateString(locale())}</p></div>
            </li>)}</ul>}
        </div>
        <div className={card}>
          <h2 className="font-semibold text-stone-900">À suivre</h2>
          <p className="mb-3 text-xs text-stone-500">Ce qui demande une action</p>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Link to="/finance-control" className="rounded-xl bg-rose-50 p-3 hover:bg-rose-100"><p className="flex items-center gap-1.5 text-xs font-medium text-rose-800"><AlertCircle className="h-3.5 w-3.5" />Factures échues</p><p className="mt-1 text-xl font-semibold text-rose-900">{followUps.overdueInvoices ?? '—'}</p></Link>
            <Link to="/boarding" className="rounded-xl bg-amber-50 p-3 hover:bg-amber-100"><p className="flex items-center gap-1.5 text-xs font-medium text-amber-800"><BedDouble className="h-3.5 w-3.5" />Retours d’internat en retard</p><p className="mt-1 text-xl font-semibold text-amber-900">{followUps.lateReturns ?? '—'}</p></Link>
          </div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-400">Plus gros soldes</p>
          {topBalances.length === 0 ? <p className="py-4 text-center text-xs text-stone-400">Aucun impayé 🎉</p> :
            <ul className="divide-y divide-stone-100">{topBalances.map((row: any) => <li key={row.studentId} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0"><p className="truncate text-sm font-medium text-stone-800">{row.name}</p><p className="text-[11px] text-stone-500">{row.classroom || '—'} · {row.matricule}</p></div>
              <span className="shrink-0 text-sm font-semibold text-stone-900" style={{ fontVariantNumeric: 'tabular-nums' }}>{row.balance.toLocaleString('fr-FR')} F</span>
            </li>)}</ul>}
        </div>
        <div className={card}>
          <h2 className="font-semibold capitalize text-stone-900">{overview ? monthLabel(overview.today.slice(0, 7), true) : 'Calendrier'}</h2>
          <p className="mb-3 text-xs text-stone-500">Encaissements jour par jour</p>
          {overview && <CollectionCalendar days={overview.daily} today={overview.today} />}
          <div className="mt-4 rounded-xl bg-[#f7f3e8] p-3">
            <p className="text-xs font-semibold text-stone-700">Appel du jour</p>
            {!roll?.marked ? <p className="mt-1 text-xs text-stone-500">Aucun appel enregistré aujourd’hui.</p> :
              <div className="mt-2 grid grid-cols-4 gap-2 text-center">
                {[['Taux', `${Number(roll.rate).toLocaleString('fr-FR')} %`], ['Présents', roll.present], ['Absents', roll.absent], ['Retards', roll.late]].map(([k, v]) =>
                  <div key={k as string}><p className="text-sm font-semibold text-stone-900">{v}</p><p className="text-[10px] text-stone-500">{k}</p></div>)}
              </div>}
          </div>
        </div>
      </section>

      {islamicOn && (islamic?.verse || islamic?.hadith) && <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {islamic.verse && <VerseCard verse={islamic.verse} />}
        {islamic.hadith && <HadithCard hadith={islamic.hadith} />}
      </section>}

      {/* Class occupancy */}
      <section className={card}>
        <div className="mb-4 flex items-center justify-between"><div><h2 className="font-semibold text-stone-900">Effectifs par classe</h2><p className="text-xs text-stone-500">Élèves inscrits par rapport à la capacité</p></div><span className="rounded-lg bg-stone-100 px-2.5 py-1 text-xs font-semibold text-stone-600">{classes.length} classes</span></div>
        <div className="grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-2 xl:grid-cols-3">
          {classes.map((c: any) => <div key={c.id}>
            <div className="mb-1 flex justify-between text-xs"><span className="font-medium text-stone-700">{c.name}</span><span className="text-stone-500" style={{ fontVariantNumeric: 'tabular-nums' }}><b className="text-stone-800">{c.studentsCount}</b> / {c.capacity} · {c.occupancyRate} %</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-[#efe3c4]"><div className={`h-full rounded-full ${c.occupancyRate > 100 ? 'bg-rose-600' : 'bg-[#b8861a]'}`} style={{ width: `${Math.min(c.occupancyRate, 100)}%` }} /></div>
          </div>)}
        </div>
      </section>

      {/* Net collections for a chosen period (accounting view kept from the previous dashboard) */}
      <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="font-semibold text-stone-900">{t('Encaissements nets')}</h2><p className="text-xs text-stone-500">{t('Payment dates follow Dakar time. Amounts due are not receipts.')}</p></div>
          <div className="flex flex-wrap gap-2 text-sm">
            <select aria-label={t('Period')} className="rounded-lg border border-stone-200 p-2" value={filter.mode} onChange={e => setFilter({ ...filter, mode: e.target.value })}><option value="today">{t('Today')}</option><option value="date">{t('Specific date')}</option><option value="range">{t('Date range')}</option><option value="all">{t('All / global')}</option></select>
            {['date', 'range'].includes(filter.mode) && <input aria-label={t('Start date')} className="rounded-lg border border-stone-200 p-2" type="date" value={filter.start} onChange={e => setFilter({ ...filter, start: e.target.value })} />}
            {filter.mode === 'range' && <input aria-label={t('End date')} className="rounded-lg border border-stone-200 p-2" type="date" value={filter.end} onChange={e => setFilter({ ...filter, end: e.target.value })} />}
          </div>
        </div>
        {loading && <p aria-live="polite" className="text-sm">{t('Loading…')}</p>}
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <p className="text-2xl font-semibold text-stone-900">{fcfa(data?.collection?.total || 0)}</p>
          {Object.entries(data?.collection?.byCategory || {}).map(([category, total]) => <p key={category} className="text-sm text-stone-600"><span className="font-medium text-stone-800">{t(category)}</span> : {Number(total).toLocaleString(locale())} F</p>)}
        </div>
        <p className="text-xs text-stone-500">{data?.collection?.count || 0} {t('Payments in selected period')} · {t('Encaissements bruts')} : {(data?.collection?.gross || 0).toLocaleString(locale())} F · {t('Remboursements')} : {(data?.collection?.refunds || 0).toLocaleString(locale())} F</p>
      </section>
    </div>
  );
};
