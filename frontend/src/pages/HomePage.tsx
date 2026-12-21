import React, { useCallback, useEffect, useState } from 'react';
import { WeekSchedule, clockingParts, sessionsText } from '../components/WorkSchedules';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { ArrowRight, HandHeart, LayoutDashboard, ScanQrCode, X } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { useFeatures } from '../auth/FeaturesContext';
import { useLiveReload } from '../live/LiveContext';
import { registerBackCloser } from '../live/backButton';
import { roleLabel, statusLabel } from '../i18n';
import api, { apeApi, classesApi, dashboardApi, staffAttendanceApi, studentsApi } from '../services/api';
import { useIsPhone } from '../utils/useIsPhone';
import { MANAGER_ROLES, legacyLanding, roleNames, shortName, useNavItems } from '../components/navItems';
import { PrayerBand, useIslamicToday } from '../components/islamic/IslamicWidgets';
import { EyeToggle, HomeBand, HomeCard, HomeFigures, HomePage as Page, Shortcuts, StatementList, fcfaShort, plural, useHiddenAmounts } from '../components/home/HomeKit';
import { DashboardPage } from './DashboardPage';
import { TransactionSheet, apeMovements, paymentDetail } from '../components/home/TransactionSheet';
import type { TransactionDetail } from '../components/home/TransactionSheet';

const TIME_ZONE = 'Africa/Dakar';
const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
/** "7h52" */
const hm = (value?: string | null) => {
  if (!value) return '';
  const [h, m] = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)).split(':');
  return `${Number(h)}h${m}`;
};
const dayLabel = (value: string | Date, options: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, ...options }).format(typeof value === 'string' ? new Date(value.length === 10 ? `${value}T12:00:00Z` : value) : value);
const statusTone = (status?: string) => status === 'ABSENT' ? 'text-rose-700' : status === 'LATE' ? 'text-amber-700' : status === 'EXCUSED' ? 'text-sky-700' : 'text-emerald-700';
const methodLabel: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', FREE_MONEY: 'Free Money', BANK_TRANSFER: 'Virement', CHECK: 'Chèque', CARD: 'Carte' };

/** Arrival / departure of a staff attendance record, in words. */
function clockingText(record: any) {
  const text = clockingParts(record);
  if (!text) return record?.status === 'ABSENT' ? 'Absent' : 'Pas encore pointé aujourd’hui';
  return `${text}${record.minutesLate > 0 ? ` · ${record.minutesLate} min de retard` : ''}`;
}

/** Administration, management and accounting. */
function ManagerHome() {
  const amounts = useHiddenAmounts();
  // Roles add up: an accountant or director who also teaches (or is oustaz) keeps his clocking card.
  const { user } = useAuth();
  const { isEnabled } = useFeatures();
  const clocks = isEnabled('staffAttendance') && (user?.roles || []).some(role => ['ENSEIGNANT', 'OUSTAZ'].includes(role.toUpperCase()));
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const closeDetail = useCallback(() => setDetail(null), []);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const load = () => { const day = todayKey(); return dashboardApi.getSummary({ mode: 'today', start: day, end: day }).then(value => { setData(value); setError(''); }).catch(e => setError(e.response?.data?.message || 'Chiffres indisponibles.')); };
  useEffect(() => { void load(); }, []);
  useLiveReload(() => load());
  const collection = data?.collection;
  const rate = data?.attendance?.rate;
  return <Page>
    <HomeBand pill={data ? plural(data.counts?.totalClasses || 0, 'classe') : undefined} label="Encaissé aujourd’hui"
      value={data ? amounts.show(collection?.total || 0) : '…'} aside={<EyeToggle hidden={amounts.hidden} onToggle={amounts.toggle} />}
      hint={error || (data ? `${plural(collection?.count || 0, 'paiement')} aujourd’hui · année ${data.academicYear}` : 'Chargement…')} />
    <HomeCard>
      <HomeFigures items={[
        { label: 'Élèves', value: data ? (data.counts?.totalStudents || 0).toLocaleString('fr-FR') : '…' },
        { label: 'Reste à payer', value: data ? amounts.compact(data.finances?.totalBalance || 0) : '…', tone: 'text-amber-800' },
        { label: 'Présence', value: rate === null || rate === undefined ? '—' : `${rate.toLocaleString('fr-FR')} %`, tone: 'text-emerald-700' },
      ]} />
      <Shortcuts items={[
        ...(clocks ? [{ to: '/teacher-badge', label: 'Badger' }] : []), { to: '/students?new=1', label: 'Inscrire' }, { to: '/finances' }, { to: '/attendance/scan' }, { to: '/attendance' },
        { to: '/reports', label: 'Bilan' }, { to: '/cashbook' }, { to: '/grades' }, { to: '/staff-attendance' }, { to: '/classes' },
      ]} />
    </HomeCard>
    <StatementList title="Derniers paiements" moreTo="/payments-history" loading={!data} empty="Aucun paiement pour le moment."
      rows={(data?.recentPayments || []).map((payment: any) => ({
        key: payment.id, onClick: () => setDetail(paymentDetail(payment)),
        title: payment.invoice?.student ? `${payment.invoice.student.firstName} ${payment.invoice.student.lastName}` : payment.paymentNumber,
        sub: `${dayLabel(payment.paymentDate, { day: 'numeric', month: 'short' })} à ${hm(payment.paymentDate)} · ${methodLabel[payment.paymentMethod] || payment.paymentMethod}`,
        value: amounts.hidden ? '•••••' : `+${fcfaShort(payment.amount)}`, valueTone: 'text-emerald-700',
      }))} />
    <Link to="/?dashboard=1" className="mt-6 flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-[#d9cba3] bg-white text-sm font-semibold text-[#30331f]">
      <LayoutDashboard className="h-5 w-5" />Voir le tableau de bord complet
    </Link>
    <TransactionSheet detail={detail} onClose={closeDetail} />
  </Page>;
}

/** Full-screen white QR code, for the attendance officer to scan. */
function FullScreenQr({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  useEffect(() => registerBackCloser('home-qr', onClose), [onClose]);
  return <div data-back-layer="home-qr" role="dialog" aria-label="Ma carte de pointage" onClick={onClose}
    className="fixed inset-0 z-[95] flex flex-col items-center justify-center gap-4 bg-white p-6 text-center">
    <button type="button" onClick={onClose} aria-label="Fermer" className="absolute right-4 top-[calc(1rem+env(safe-area-inset-top))] rounded-full bg-stone-100 p-3 text-stone-700"><X className="h-6 w-6" /></button>
    <img src={src} alt="QR code de pointage" className="aspect-square w-full max-w-[min(90vw,26rem)]" />
    <p className="text-lg font-bold text-stone-900">{name}</p>
    <p className="text-sm text-stone-500">Présentez ce code au contrôleur. Touchez l’écran pour fermer.</p>
  </div>;
}

/** Teacher, or oustaz of the Quran circles (no classes): both clock in with their personal QR card. */
function TeacherHome({ oustaz = false }: { oustaz?: boolean }) {
  const { user } = useAuth();
  const { isEnabled } = useFeatures();
  const clocking = isEnabled('staffAttendance');
  const islamicOn = oustaz && isEnabled('islamicLife');
  const { data: islamic } = useIslamicToday(islamicOn);
  const [qr, setQr] = useState('');
  const [full, setFull] = useState(false);
  const [history, setHistory] = useState<any>(null);
  const [classes, setClasses] = useState<any[] | null>(null);
  const loadHistory = () => staffAttendanceApi.myHistory().then(setHistory).catch(() => undefined);
  useEffect(() => {
    if (!oustaz) classesApi.getAll().then(setClasses).catch(() => setClasses([]));
    if (!clocking) return;
    void loadHistory();
    staffAttendanceApi.myCard().then(card => QRCode.toDataURL(card.code, { width: 560, margin: 1 })).then(setQr).catch(() => undefined);
  }, [clocking]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveReload(() => { if (clocking) void loadHistory(); }, ['staff-attendance']);
  const name = `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || '';
  const records: any[] = history?.records || [];
  const today = records.find(record => String(record.date).slice(0, 10) === todayKey());
  const pupils = (classes || []).reduce((sum, c) => sum + (c._count?.enrollments || 0), 0);
  return <Page>
    <HomeBand pill={oustaz ? roleLabel('OUSTAZ') : classes ? plural(classes.length, 'classe') : undefined} label={clocking ? 'Ma carte de pointage' : 'Mon espace enseignant'}
      value={<span className="block text-2xl font-black leading-tight">{name}</span>}
      hint={clocking ? (history ? clockingText(today) : 'Chargement…') : `${roleLabel('ENSEIGNANT')}`} />
    <HomeCard>
      {clocking ? <button type="button" onClick={() => qr && setFull(true)} aria-label="Afficher mon QR code en plein écran"
        className="mx-auto flex w-full max-w-[15rem] flex-col items-center gap-2 rounded-3xl bg-[#f5efdd] p-3 active:scale-[.98]">
        <span className="block w-full rounded-2xl bg-white p-3 shadow-sm">{qr ? <img src={qr} alt="QR code de pointage" className="aspect-square w-full" /> : <span className="block aspect-square w-full animate-pulse rounded-xl bg-stone-100" />}</span>
        <span className="flex items-center gap-1.5 text-sm font-semibold text-[#30331f]"><ScanQrCode className="h-4 w-4" />Toucher pour agrandir</span>
      </button>
        : <HomeFigures items={[{ label: 'Classes', value: classes ? classes.length : '…' }, { label: 'Élèves', value: classes ? pupils.toLocaleString('fr-FR') : '…' }]} />}
      <Shortcuts items={oustaz ? [
        { to: '/teacher-badge', label: 'Badger' }, { to: '/quran-memorization' }, { to: '/quran-circles' }, { to: '/quran' },
        { to: '/islamic-life' }, { to: '/messages' }, { to: '/requests' },
      ] : [
        { to: '/teacher-badge', label: 'Badger' }, { to: '/attendance', label: 'Appel' }, { to: '/grades' }, { to: '/students' },
        { to: '/class-lists' }, { to: '/quran-memorization' }, { to: '/messages' },
      ]} />
    </HomeCard>
    {!oustaz && <StatementList title="Mes classes" loading={!classes} empty="Aucune classe ne vous est attribuée."
      rows={(classes || []).map(c => ({ key: c.id, title: c.name, sub: c.level && c.level !== c.name ? c.level : undefined, value: plural(c._count?.enrollments || 0, 'élève'), valueTone: 'text-stone-700', to: `/students?classId=${encodeURIComponent(c.id)}` }))} />}
    {clocking && <StatementList title="Mes derniers pointages" moreTo="/teacher-badge" loading={!history} empty="Aucun pointage pour le moment."
      rows={records.slice(0, 5).map(record => ({
        key: record.id, title: dayLabel(String(record.date).slice(0, 10)), sub: clockingParts(record) || '—',
        value: record.minutesLate > 0 ? `${record.minutesLate} min` : statusLabel(record.status), valueTone: statusTone(record.status),
      }))} />}
    {clocking && history?.schedule && <WeekSchedule schedule={history.schedule} className="mt-6" />}
    {islamicOn && islamic && <div className="mt-6"><PrayerBand data={islamic} compact /></div>}
    {full && qr && <FullScreenQr src={qr} name={name} onClose={() => setFull(false)} />}
  </Page>;
}

/** Parent who also sits on the parents' association board: the APE cash under their children. */
function ApeBoardSection() {
  const amounts = useHiddenAmounts();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const load = () => apeApi.summary().then(value => { setData(value); setError(''); }).catch(e => setError(e.response?.data?.message || 'Caisse indisponible.'));
  useEffect(() => { void load(); }, []);
  useLiveReload(() => load());
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const closeDetail = useCallback(() => setDetail(null), []);
  const totals = data?.totals;
  const shown = apeMovements(data).slice(0, 5);
  return <>
    <section className="mt-6 rounded-3xl bg-[#30331f] p-5 text-white shadow-md">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-amber-200">Bureau de l’APE{data?.monthLabel ? ` · ${data.monthLabel}` : ''}</p>
        <EyeToggle hidden={amounts.hidden} onToggle={amounts.toggle} />
      </div>
      <p className="mt-1 text-sm text-stone-300">Solde en caisse</p>
      <p className="text-3xl font-black">{data ? amounts.show(totals?.balance || 0) : error || '…'}</p>
      {data && <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-xl bg-white/10 p-2"><p className="text-stone-300">Ce mois</p><p className="mt-0.5 text-sm font-bold">{amounts.compact(totals.monthCollected)}</p></div>
        <div className="rounded-xl bg-white/10 p-2"><p className="text-stone-300">Familles à jour</p><p className="mt-0.5 text-sm font-bold">{totals.paid} / {totals.families}</p></div>
        <div className="rounded-xl bg-white/10 p-2"><p className="text-stone-300">Impayés</p><p className="mt-0.5 text-sm font-bold text-amber-200">{amounts.compact(totals.arrears)}</p></div>
      </div>}
      <Link to="/ape" className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-white px-4 text-base font-bold text-[#30331f] active:scale-[.98]"><HandHeart className="h-5 w-5" />Encaisser une cotisation</Link>
    </section>
    <StatementList title="Derniers encaissements APE" moreTo="/ape/history" loading={!data && !error} empty="Aucun encaissement pour le moment."
      rows={shown.map(m => {
        const sub = `${dayLabel(m.date, { day: 'numeric', month: 'short' })} · ${m.kindLabel ? `${m.kindLabel} · ` : ''}${methodLabel[m.method] || m.method || ''}${m.months.length ? ` · ${m.months.map(monthShort).join(', ')}` : ''}`;
        return { key: m.key, onClick: () => setDetail(m.detail), title: m.cancelled ? <s className="text-stone-400">{m.title}</s> : m.title, sub: m.cancelled ? `Annulé · ${sub}` : sub,
          value: amounts.hidden ? '•••••' : `${m.sign < 0 ? '−' : '+'}${fcfaShort(m.amount)}`, valueTone: m.cancelled ? 'text-stone-400 line-through' : m.sign < 0 ? 'text-rose-700' : 'text-emerald-700' };
      })} />
    <TransactionSheet detail={detail} onClose={closeDetail} />
  </>;
}

function ParentHome() {
  const amounts = useHiddenAmounts();
  const { hasRole } = useAuth();
  const { isEnabled } = useFeatures();
  const board = isEnabled('ape') && hasRole(['ASSOCIATION_PARENTS']);
  const [children, setChildren] = useState<any[] | null>(null);
  const load = () => studentsApi.getAll().then(setChildren).catch(() => setChildren(current => current || []));
  useEffect(() => { void load(); }, []);
  useLiveReload(() => load());
  const balanceOf = (child: any) => (child.invoices || []).filter((invoice: any) => !invoice.cancelledAt).reduce((sum: number, invoice: any) => sum + Number(invoice.balance || 0), 0);
  const list = children || [];
  const total = list.reduce((sum, child) => sum + balanceOf(child), 0);
  const owing = list.filter(child => balanceOf(child) > 0).length;
  return <Page>
    <HomeBand pill={children ? plural(list.length, 'enfant') : undefined} label="Reste à payer"
      value={children ? amounts.show(total) : '…'} aside={<EyeToggle hidden={amounts.hidden} onToggle={amounts.toggle} />}
      hint={!children ? 'Chargement…' : total > 0 ? 'Pour l’ensemble de vos enfants' : 'Tout est réglé, merci !'} />
    <HomeCard>
      <HomeFigures items={[{ label: 'Enfants inscrits', value: children ? list.length : '…' }, { label: 'Avec un reste à payer', value: children ? owing : '…', tone: owing ? 'text-amber-800' : 'text-emerald-700' }]} />
      <Shortcuts items={[
        { to: '/parent-portal' }, ...(board ? [{ to: '/ape' }, { to: '/ape/parents' }] : []), { to: '/requests' }, { to: '/school-information' }, { to: '/messages' }, { to: '/quran' }, { to: '/islamic-life' },
      ]} />
    </HomeCard>
    <StatementList title="Mes enfants" moreTo="/parent-portal" loading={!children} empty="Aucun enfant rattaché à votre compte. Contactez le secrétariat."
      rows={list.map(child => {
        const balance = balanceOf(child);
        return { key: child.id, title: `${child.firstName} ${child.lastName}`, sub: `${child.enrollments?.[0]?.classroom?.name || '—'} · ${child.matricule || ''}`,
          value: balance > 0 ? amounts.show(balance) : 'À jour', valueTone: balance > 0 ? 'text-amber-800' : 'text-emerald-700', to: `/parent-portal?child=${encodeURIComponent(child.id)}` };
      })} />
    {board && <ApeBoardSection />}
  </Page>;
}

function ControllerHome() {
  const [roster, setRoster] = useState<any>(null);
  const load = () => api.get('/staff-attendance').then(r => setRoster(r.data)).catch(() => setRoster((current: any) => current || { teachers: [] }));
  const { isEnabled } = useFeatures();
  const clocking = isEnabled('staffAttendance');
  useEffect(() => { if (clocking) void load(); }, [clocking]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveReload(() => { if (clocking) void load(); }, ['staff-attendance']);
  const teachers: any[] = roster?.teachers || [];
  // Only the staff with a session today (on Saturday, the Quran circles).
  const scheduled = teachers.filter(teacher => !teacher.sessions || teacher.sessions.length);
  const arrived = scheduled.filter(teacher => teacher.attendance?.checkInAt || teacher.attendance?.secondInAt).length;
  const scanTo = clocking ? '/staff-attendance' : '/attendance/scan';
  return <Page>
    <HomeBand pill="Contrôle" label={dayLabel(new Date())}
      value={clocking ? (roster ? `${arrived} / ${scheduled.length}` : '…') : undefined}
      hint={clocking ? (roster?.holiday ? `Jour férié : ${roster.holiday.name}` : roster?.isRestDay ? 'Jour de repos' : 'enseignants et oustaz arrivés') : 'Contrôle des présences'} />
    <HomeCard>
      <Link to={scanTo} className="flex min-h-16 items-center justify-center gap-3 rounded-2xl bg-emerald-600 px-4 text-lg font-bold text-white shadow-md shadow-emerald-900/20 active:scale-[.98]">
        <ScanQrCode className="h-7 w-7" />Scanner une carte
      </Link>
      <Shortcuts items={[
        { to: '/attendance/scan' }, { to: '/attendance' }, { to: '/staff-attendance' }, { to: '/preschool' }, { to: '/messages' }, { to: '/requests' }, { to: '/quran' },
      ]} />
    </HomeCard>
    {clocking && <StatementList title="Personnel aujourd’hui" moreTo="/staff-attendance" loading={!roster} empty="Aucun membre du personnel enregistré."
      rows={teachers.map(teacher => ({
        key: teacher.id, title: <>{`${teacher.firstName || ''} ${teacher.lastName || ''}`.trim() || teacher.username}{teacher.staffRole === 'OUSTAZ' && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-amber-800">Oustaz</span>}</>,
        sub: teacher.sessions && !teacher.sessions.length ? `Pas de séance aujourd’hui · horaire ${teacher.groupLabel}`
          : clockingText(teacher.attendance).replace('Pas encore pointé aujourd’hui', `Pas encore arrivé${teacher.sessions ? ` · ${sessionsText(teacher.sessions)}` : ''}`),
        value: teacher.attendance ? statusLabel(teacher.attendance.status) : '—', valueTone: teacher.attendance ? statusTone(teacher.attendance.status) : 'text-stone-400',
      }))} />}
  </Page>;
}

const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthShort = (key: string) => `${MONTHS_SHORT[Number(key.slice(5, 7)) - 1] || key} ${key.slice(2, 4)}`;

/** Parents' association: what is in the cash box and the latest receipts. */
function ApeHome() {
  const amounts = useHiddenAmounts();
  const { isEnabled } = useFeatures();
  const islamicOn = isEnabled('islamicLife');
  const { data: islamic } = useIslamicToday(islamicOn);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const load = () => apeApi.summary().then(value => { setData(value); setError(''); }).catch(e => setError(e.response?.data?.message || 'Caisse indisponible.'));
  useEffect(() => { void load(); }, []);
  useLiveReload(() => load());
  const totals = data?.totals;
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const closeDetail = useCallback(() => setDetail(null), []);
  const movements = apeMovements(data);
  const shown = movements.slice(0, 8);
  return <Page>
    <HomeBand pill={data?.monthLabel} label="Solde en caisse" value={data ? amounts.show(totals?.balance || 0) : '…'} aside={<EyeToggle hidden={amounts.hidden} onToggle={amounts.toggle} />}
      hint={error || (data ? `Cotisations ${amounts.show(totals.collected)} · dépenses ${amounts.show(totals.expenses)}` : 'Chargement…')} />
    <HomeCard>
      <HomeFigures items={[
        { label: 'Encaissé ce mois', value: data ? amounts.compact(totals.monthCollected) : '…', tone: 'text-emerald-700' },
        { label: 'Familles à jour', value: data ? `${totals.paid} / ${totals.families}` : '…' },
        { label: 'Impayés', value: data ? amounts.compact(totals.arrears) : '…', tone: 'text-amber-800' },
      ]} />
      <Link to="/ape" className="mt-4 flex min-h-14 items-center justify-center gap-3 rounded-2xl bg-[#30331f] px-4 text-base font-bold text-white shadow-md active:scale-[.98]"><HandHeart className="h-6 w-6" />Encaisser une cotisation</Link>
      <Shortcuts items={['/ape', '/ape/parents', '/messages', '/requests', '/quran', '/islamic-life'].map(to => ({ to }))} />
    </HomeCard>
    <StatementList title="Derniers encaissements" moreTo="/ape/history" loading={!data && !error} empty="Aucun encaissement pour le moment."
      rows={shown.map(m => {
        const sub = `${dayLabel(m.date, { day: 'numeric', month: 'short' })} · ${m.kindLabel ? `${m.kindLabel} · ` : ''}${methodLabel[m.method] || m.method || ''}${m.months.length ? ` · ${m.months.map(monthShort).join(', ')}` : ''}`;
        return { key: m.key, onClick: () => setDetail(m.detail), title: m.cancelled ? <s className="text-stone-400">{m.title}</s> : m.title, sub: m.cancelled ? `Annulé · ${sub}` : sub,
        value: amounts.hidden ? '•••••' : `${m.sign < 0 ? '−' : '+'}${fcfaShort(m.amount)}`, valueTone: m.cancelled ? 'text-stone-400 line-through' : m.sign < 0 ? 'text-rose-700' : 'text-emerald-700' };
      })} />
    {islamicOn && islamic && <div className="mt-6"><PrayerBand data={islamic} compact /></div>}
    <TransactionSheet detail={detail} onClose={closeDetail} />
  </Page>;
}

const OTHER_HOMES: Record<string, { main: string; shortcuts: string[] }> = {
  SURVEILLANT_INTERNAT: { main: '/boarding', shortcuts: ['/boarding', '/messages', '/requests', '/quran', '/islamic-life', '/school-information'] },
  OUSTAZ: { main: '/quran-memorization', shortcuts: ['/quran-memorization', '/quran-circles', '/quran', '/islamic-life', '/messages', '/requests'] },
  ASSOCIATION_PARENTS: { main: '/ape', shortcuts: ['/ape', '/ape/parents', '/messages', '/requests', '/quran', '/islamic-life'] },
};

/** Supervisor, oustaz, parents' association…: their main module in one tap. */
function OtherHome({ role }: { role?: string }) {
  const { isEnabled } = useFeatures();
  const islamicOn = isEnabled('islamicLife');
  const { data: islamic } = useIslamicToday(islamicOn);
  const items = useNavItems();
  const setup = OTHER_HOMES[role || ''] || { main: '/profile', shortcuts: ['/messages', '/requests', '/quran', '/islamic-life', '/school-information', '/profile'] };
  const main = items.find(item => item.to === setup.main) || items.find(item => item.to === '/profile');
  const MainIcon = main?.icon || ArrowRight;
  return <Page>
    <HomeBand pill={role ? roleLabel(role) : undefined} label="Votre espace" value={<span className="block text-2xl font-black leading-tight">{main?.label || 'Mon profil'}</span>} hint="Tout ce dont vous avez besoin, à portée de main." />
    <HomeCard>
      {main && <Link to={main.to} className="flex min-h-16 items-center justify-center gap-3 rounded-2xl bg-[#30331f] px-4 text-lg font-bold text-white shadow-md active:scale-[.98]">
        <MainIcon className="h-7 w-7" />Ouvrir {shortName(main.to, main.label)}
      </Link>}
      <Shortcuts items={setup.shortcuts.map(to => ({ to }))} />
    </HomeCard>
    {islamicOn && islamic && <div className="mt-6"><PrayerBand data={islamic} compact /></div>}
  </Page>;
}

/**
 * Route "/". On a phone: a home page for each role. On a computer: the dashboard for the
 * administration, and the former landing page for the other roles.
 */
export function HomeRoute() {
  const phone = useIsPhone();
  const { user, hasRole } = useAuth();
  const [params] = useSearchParams();
  const manager = hasRole(MANAGER_ROLES);
  const { isEnabled } = useFeatures();
  const apeOn = isEnabled('ape');
  if (manager && (!phone || params.has('dashboard'))) return <DashboardPage />;
  if (!phone && !manager) {
    const destination = legacyLanding(hasRole);
    if (destination !== '/') return <Navigate to={destination} replace />;
  }
  const roles = (user?.roles || []).map(role => role.toUpperCase());
  const role = roleNames.find(name => roles.includes(name));
  if (manager) return <ManagerHome />;
  if (role === 'ENSEIGNANT') return <TeacherHome />;
  if (role === 'PARENT') return <ParentHome />;
  if (role === 'CONTROLEUR_PRESENCE') return <ControllerHome />;
  if (role === 'OUSTAZ' && isEnabled('staffAttendance')) return <TeacherHome oustaz />;
  if (role === 'ASSOCIATION_PARENTS' && apeOn) return <ApeHome />;
  return <OtherHome role={role} />;
}
