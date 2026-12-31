import { useEffect, useState } from 'react';
import { useLiveReload } from '../live/LiveContext';
import { BookHeart, BookOpenText, CalendarCheck, FileText, GraduationCap, HandHeart, Receipt, UserRound } from 'lucide-react';
import api, { apeApi, preschoolApi, quranMemorizationApi, studentsApi } from '../services/api';
import { APE_REFRESH_MS } from './ApePage';
import { APPRECIATIONS, STATUS, printMemorizationSheet } from './QuranMemorizationPage';
import { SURAHS } from '../config/quranSurahs';
import { useFeatures } from '../auth/FeaturesContext';
import { MEALS, MOODS, NAPS } from './PreschoolPage';
import { printSchoolDocument, escapeHtml } from '../utils/schoolDocuments';
import { downloadParentReceipt } from '../utils/parentReceipt';
import { money } from '../config/school';
import { useAuth } from '../auth/AuthContext';
import { useSearchParams } from 'react-router-dom';

type Tab = 'invoices' | 'attendance' | 'grades' | 'quran' | 'documents' | 'diary';
const tabs: { id: Tab; label: string; icon: typeof Receipt }[] = [
  { id: 'invoices', label: 'Factures et reçus', icon: Receipt },
  { id: 'attendance', label: 'Présences', icon: CalendarCheck },
  { id: 'grades', label: 'Notes et bulletins', icon: GraduationCap },
  { id: 'documents', label: 'Documents', icon: FileText },
];
const attendanceLabels: Record<string, { label: string; className: string }> = {
  PRESENT: { label: 'Présent', className: 'bg-emerald-50 text-emerald-700' },
  ABSENT: { label: 'Absent', className: 'bg-rose-50 text-rose-700' },
  LATE: { label: 'En retard', className: 'bg-amber-50 text-amber-800' },
  EXCUSED: { label: 'Absence justifiée', className: 'bg-sky-50 text-sky-700' },
};
const termLabels: Record<string, string> = { TRIMESTRE_1: '1er trimestre', TRIMESTRE_2: '2e trimestre', TRIMESTRE_3: '3e trimestre' };
const apeStatus: Record<string, { label: string; className: string }> = {
  PAID: { label: 'Payée', className: 'bg-emerald-50 text-emerald-700' },
  PARTIAL: { label: 'Partielle', className: 'bg-amber-50 text-amber-800' },
  UNPAID: { label: 'Non payée', className: 'bg-rose-50 text-rose-700' },
};

/** Parents' association contributions, month by month (fund per parent, lotion and gel per child), read only and kept current. */
function ApeContributions() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    const load = () => apeApi.mine().then(setData).catch(() => undefined);
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, APE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);
  if (!data?.children?.length) return null;
  const line = (label: string, row: any) => <li key={label} className="py-2 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium text-stone-800">{label}</span>
      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${apeStatus[row.status].className}`}>{row.status === 'PAID' ? 'À jour' : `Reste ${money(row.remaining)}`}</span>
    </div>
    {row.months.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{row.months.map((month: any) => <span key={month.month} className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${apeStatus[month.status].className}`}>{month.label} · {apeStatus[month.status].label.toLowerCase()}</span>)}</div>}
    {row.receipts.length > 0 && <p className="mt-1 text-xs text-stone-500">{row.receipts.map((receipt: any) => `Reçu ${receipt.number} (${receipt.monthLabel}) · ${new Date(receipt.paidOn).toLocaleDateString('fr-FR', { timeZone: 'UTC' })}`).join(' — ')}</p>}
  </li>;
  return <section className="rounded-2xl border border-violet-100 bg-white p-4 shadow-sm sm:p-5">
    <h3 className="flex items-center gap-2 font-bold text-stone-900"><HandHeart className="h-5 w-5 text-violet-700"/>Cotisations de l’association des parents — {data.year.name}</h3>
    <p className="mt-1 text-xs text-stone-500">Chaque mois depuis {data.startLabel} : caisse de l’APE {money(data.fund.amount)} par parent · lait de corps et gel douche {money(data.amount)} par enfant interne. À régler auprès du bureau de l’APE (séparé des frais de scolarité) par le responsable principal{data.payer ? ` : ${data.payer}` : ''}. Payé à ce jour : <b>{money(data.paid)}</b> sur {money(data.due)}.</p>
    <ul className="mt-3 divide-y divide-stone-100">
      {line('Caisse de l’APE', data.fund)}
      {data.children.map((child: any) => line(`Lait de corps et gel douche — ${child.name}`, child))}
    </ul>
  </section>;
}

const button = 'inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50';

export function ParentPortalPage() {
  const { user } = useAuth();
  const { isEnabled } = useFeatures();
  const [preschool, setPreschool] = useState<Record<string, any>>({});
  const [children, setChildren] = useState<any[]>([]);
  const [student, setStudent] = useState<any>(null);
  const [tab, setTab] = useState<Tab>('invoices');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const select = async (id: string) => {
    setError('');
    try { setStudent(await studentsApi.getOne(id)); }
    catch (e: any) { setError(e.response?.data?.message || 'Dossier indisponible.'); }
  };
  // "?child=<id>" (phone home page): that child's file opens directly.
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const wanted = searchParams.get('child');
    studentsApi.getAll()
      .then(rows => { setChildren(rows); const chosen = rows.find((row: any) => row.id === wanted) || (rows.length === 1 ? rows[0] : null); if (chosen) void select(chosen.id); })
      .catch(e => setError(e.response?.data?.message || 'Chargement impossible.'))
      .finally(() => setLoading(false));
    if (isEnabled('preschool') && isEnabled('preschool.diary')) preschoolApi.forParent().then((rows: any[]) => setPreschool(Object.fromEntries(rows.map(row => [row.id, row])))).catch(() => undefined);
  }, []);
  // What the school records (payment, absence, report card…) appears without reloading the page.
  useLiveReload(() => {
    studentsApi.getAll().then(setChildren).catch(() => undefined);
    if (student) studentsApi.getOne(student.id).then(setStudent).catch(() => undefined);
    if (student && tab === 'quran') quranMemorizationApi.student(student.id).then(setQuran).catch(() => undefined);
  });
  const [quran, setQuran] = useState<any>(null);
  useEffect(() => {
    setQuran(null);
    if (student && tab === 'quran') quranMemorizationApi.student(student.id).then(setQuran).catch(() => setQuran({ entries: [], summary: null }));
  }, [student?.id, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const notebook = student ? preschool[student.id] : null;
  const withQuran = isEnabled('quranMemorization') ? [...tabs.slice(0, 3), { id: 'quran' as Tab, label: 'Coran', icon: BookOpenText }, ...tabs.slice(3)] : tabs;
  const shownTabs = notebook ? [...withQuran, { id: 'diary' as Tab, label: 'Cahier de liaison', icon: BookHeart }] : withQuran;
  const download = async (doc: any) => {
    try {
      const response = await api.get(`/parent-portal/students/${student.id}/documents/${doc.id}`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data); const link = document.createElement('a');
      link.href = url; link.download = doc.originalName; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('Téléchargement impossible.'); }
  };
  const balanceOf = (child: any) => (child.invoices || []).reduce((sum: number, invoice: any) => sum + Number(invoice.balance || 0), 0);
  const invoices = (student?.invoices || []).filter((invoice: any) => !invoice.cancelledAt);

  return <div className="mx-auto max-w-5xl space-y-5">
    <section className="rounded-2xl bg-gradient-to-br from-[#30331f] via-[#3d4128] to-[#6b5b26] p-5 text-white shadow-lg ring-1 ring-[#b3973f]/30 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-wider text-amber-200">Espace parents</p>
      <h2 className="mt-1 text-xl font-bold sm:text-2xl">Bonjour {user?.firstName || ''}</h2>
      <p className="mt-1 text-sm text-white/80">Retrouvez les factures, les présences, les notes et les documents de vos enfants.</p>
    </section>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {isEnabled('ape') && <ApeContributions />}
    {loading ? <p className="p-6 text-center text-sm text-stone-500">Chargement…</p> : !children.length
      ? <p className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-sm text-stone-600">Aucun enfant rattaché à votre compte. Contactez le secrétariat pour vérifier le rattachement.</p>
      : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children.map(child => {
        const selected = student?.id === child.id; const balance = balanceOf(child);
        return <button key={child.id} type="button" onClick={() => void select(child.id)}
          className={`flex min-w-0 items-center gap-3 rounded-2xl border bg-white p-4 text-left shadow-sm transition ${selected ? 'border-[#b3973f] ring-2 ring-[#b3973f]/30' : 'border-stone-200 hover:border-[#b3973f]/60'}`}>
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-50 font-bold text-amber-800">{child.firstName?.[0]}{child.lastName?.[0]}</span>
          <span className="min-w-0 flex-1"><b className="block truncate text-stone-900">{child.firstName} {child.lastName}</b><span className="block text-xs text-stone-500">{child.enrollments?.[0]?.classroom?.name || '—'} · {child.matricule}</span>
            <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${balance > 0 ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>{balance > 0 ? `Reste à payer : ${money(balance)}` : 'À jour'}</span></span>
        </button>;
      })}</div>}

    {student && <section className="space-y-4">
      <div className="flex items-center gap-2 text-stone-800"><UserRound className="h-5 w-5 text-[#8a7330]"/><h3 className="text-lg font-bold">{student.firstName} {student.lastName}</h3></div>
      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-stone-200 bg-white p-1 shadow-sm">
        {shownTabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setTab(id)}
          className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${tab === id ? 'bg-[#30331f] text-white' : 'text-stone-600 hover:bg-stone-100'}`}><Icon className="h-4 w-4"/>{label}</button>)}
      </nav>
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
        {tab === 'invoices' && <ul className="divide-y divide-stone-100">{invoices.map((invoice: any) => <li key={invoice.id} className="space-y-2 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-stone-900">{invoice.title}</p><p className="text-xs text-stone-500">Montant {money(invoice.amount)} · payé {money(invoice.paidAmount)}</p></div>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${invoice.balance > 0 ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>{invoice.balance > 0 ? `Reste ${money(invoice.balance)}` : 'Payée'}</span></div>
          <div className="flex flex-wrap gap-2">
            {invoice.payments?.filter((payment: any) => !payment.cancelledAt).map((payment: any) => <button key={payment.id} className={button} onClick={() => void downloadParentReceipt({ payment, invoice: { ...invoice, student } })}>Télécharger le reçu {payment.paymentNumber} (PDF)</button>)}</div>
        </li>)}{!invoices.length && <p className="text-sm text-stone-500">Aucune facture.</p>}</ul>}

        {tab === 'attendance' && <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2 text-center">{([['Présences', student.attendanceSummary?.present, 'text-emerald-700'], ['Absences', student.attendanceSummary?.absent, 'text-rose-700'], ['Retards', student.attendanceSummary?.late, 'text-amber-700']] as [string, number, string][]).map(([label, value, color]) => <div key={label} className="rounded-xl bg-stone-50 p-3"><p className={`text-2xl font-bold ${color}`}>{value ?? 0}</p><p className="text-xs text-stone-500">{label}</p></div>)}</div>
          <ul className="divide-y divide-stone-100">{student.attendances?.map((row: any) => { const state = attendanceLabels[row.status] || { label: row.status, className: 'bg-stone-100' }; return <li key={row.id} className="flex items-center justify-between py-2 text-sm"><span>{new Date(row.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}<span className="block text-xs text-stone-500">{row.classroom?.name}</span></span><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${state.className}`}>{state.label}</span></li>; })}</ul>
        </div>}

        {tab === 'grades' && <div className="space-y-4">
          {student.reportCards?.length > 0 && <div className="grid gap-3 sm:grid-cols-3">{student.reportCards.map((card: any) => <div key={card.id} className="rounded-xl border border-stone-100 bg-stone-50 p-3">
            <p className="text-xs font-semibold uppercase text-stone-500">{termLabels[card.term] || card.term}</p><p className="text-2xl font-bold text-stone-900">{card.overallAverage}<span className="text-sm font-normal text-stone-500">/10</span></p>{card.classAverage ? <p className="text-xs text-stone-500">Moyenne de la classe : {Number(card.classAverage).toFixed(2)}/10</p> : null}{card.rank ? <p className="text-xs text-stone-500">Rang : {card.rank}</p> : null}
            <button className={`${button} mt-2`} onClick={() => printSchoolDocument('Bulletin scolaire', `<h3>${escapeHtml(student.firstName)} ${escapeHtml(student.lastName)}</h3><p>${escapeHtml(card.classroom?.name)} — ${escapeHtml(termLabels[card.term] || card.term)}</p><p>Moyenne : ${escapeHtml(card.overallAverage)}/10${card.classAverage ? ` — Moyenne de la classe : ${escapeHtml(Number(card.classAverage).toFixed(2))}/10` : ''}${card.rank ? ` — Rang : ${escapeHtml(card.rank)}` : ''}</p><p>${escapeHtml(card.appreciation || '')}</p><p>${escapeHtml(card.teacherRemarks || '')}</p><p>${escapeHtml(card.directorRemarks || '')}</p>`)}>Imprimer le bulletin</button>
          </div>)}</div>}
          <ul className="divide-y divide-stone-100">{student.grades?.map((row: any) => <li key={row.id} className="flex items-center justify-between py-2 text-sm"><span>{row.subject?.name}<span className="block text-xs text-stone-500">{termLabels[row.term] || row.term}</span></span><b className="text-stone-900">{row.score}/{row.maxScore}</b></li>)}</ul>
          {!student.grades?.length && !student.reportCards?.length && <p className="text-sm text-stone-500">Aucune note pour le moment.</p>}
        </div>}

        {tab === 'quran' && <div className="space-y-4">
          {!quran ? <p className="text-sm text-stone-500">Chargement…</p> : !quran.entries?.length ? <p className="text-sm text-stone-500">Aucune récitation enregistrée pour le moment.</p> : <>
            <div className="grid grid-cols-3 gap-2 text-center">{([['Mémorisées', quran.summary.memorized, 'text-emerald-700'], ['En cours', quran.summary.learning, 'text-amber-700'], ['Juz’ Amma', `${quran.summary.juzAmma}/${quran.summary.juzAmmaTotal}`, 'text-stone-900']] as const).map(([label, value, color]) => <div key={label} className="rounded-xl bg-stone-50 p-3"><p className={`text-xl font-bold ${color}`}>{value}</p><p className="text-xs text-stone-500">{label}</p></div>)}</div>
            <button className={button} onClick={() => printMemorizationSheet(quran)}>Imprimer la fiche</button>
            <ul className="divide-y divide-stone-100">{quran.entries.map((entry: any) => { const surah = SURAHS[entry.surah - 1]; const state = STATUS[entry.status as keyof typeof STATUS]; return <li key={entry.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0"><b className="text-stone-900">{surah[0]}. {surah[2]}</b> <span dir="rtl" lang="ar" className="text-stone-600">{surah[1]}</span><span className="block text-xs text-stone-500">{entry.recitedAt ? `Récitée le ${new Date(entry.recitedAt).toLocaleDateString('fr-FR', { timeZone: 'UTC' })}` : ''}{entry.appreciation ? ` · ${APPRECIATIONS[entry.appreciation]}` : ''}{entry.comment ? ` · ${entry.comment}` : ''}</span></span>
              <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold ${state?.badge || 'bg-stone-100'}`}>{state?.label || entry.status}</span>
            </li>; })}</ul>
          </>}
        </div>}

        {tab === 'diary' && notebook && <div className="space-y-4">
          {notebook.persons.length > 0 && <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"><b>Personnes autorisées à récupérer {student.firstName} :</b> vous-même, {notebook.persons.map((p: any) => `${p.fullName} (${p.relation})`).join(', ')}.</div>}
          {notebook.pickups.length > 0 && <p className="text-xs text-stone-500">Dernière sortie : {new Date(notebook.pickups[0].pickedUpAt).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} avec {notebook.pickups[0].personName}.</p>}
          <ul className="space-y-2">{notebook.diary.map((page: any) => <li key={page.date} className="rounded-xl border border-stone-200 p-3 text-sm">
            <p className="font-semibold capitalize text-stone-900">{new Date(page.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</p>
            <p className="mt-1 flex flex-wrap gap-1.5 text-xs">{[MEALS[page.meal], NAPS[page.nap], MOODS[page.mood]].filter(Boolean).map(label => <span key={label} className="rounded-full bg-pink-50 px-2 py-0.5 font-semibold text-pink-800">{label}</span>)}</p>
            {page.activities && <p className="mt-1 text-stone-700">Activités : {page.activities}</p>}
            {page.health && <p className="text-rose-700">Santé : {page.health}</p>}
            {page.message && <p className="mt-1 rounded-lg bg-amber-50 p-2 text-amber-900">« {page.message} » — {page.actorName}</p>}
          </li>)}{!notebook.diary.length && <p className="text-sm text-stone-500">Le cahier de liaison est encore vide.</p>}</ul>
        </div>}

        {tab === 'documents' && <div className="flex flex-wrap gap-2">{student.documents?.map((doc: any) => <button key={doc.id} onClick={() => void download(doc)} className={button}><FileText className="h-4 w-4"/>{doc.originalName}</button>)}{!student.documents?.length && <p className="text-sm text-stone-500">Aucun document disponible.</p>}</div>}
      </div>
    </section>}
  </div>;
}
