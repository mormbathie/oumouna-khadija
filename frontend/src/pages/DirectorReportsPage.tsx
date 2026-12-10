import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, FileChartColumn, Eye, Send } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { directorReportsApi, type DirectorReport } from '../services/api';
import { DirectorReportSettingsPanel } from '../components/DirectorReportSettingsPanel';

const emailLabels: Record<string, { label: string; className: string }> = {
  SENT: { label: 'E-mail envoyé', className: 'bg-emerald-50 text-emerald-700' },
  PARTIAL: { label: 'E-mail envoyé en partie', className: 'bg-amber-50 text-amber-700' },
  FAILED: { label: 'E-mail non envoyé', className: 'bg-rose-50 text-rose-700' },
  NONE: { label: 'Sans e-mail', className: 'bg-stone-100 text-stone-600' },
  PENDING: { label: 'Envoi en cours', className: 'bg-stone-100 text-stone-600' },
};
const recipientStatus: Record<string, string> = { SENT: 'envoyé', FAILED: 'échec', NO_EMAIL: 'pas d’adresse e-mail' };
const dateTime = (value: string) => new Date(value).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const today = () => new Date().toISOString().slice(0, 10);

export function DirectorReportsPage() {
  const { hasRole } = useAuth();
  const isAdmin = hasRole('ADMIN'), canSend = hasRole(['ADMIN', 'DIRECTEUR']);
  const [searchParams] = useSearchParams();
  const highlighted = searchParams.get('id');
  const [kind, setKind] = useState('');
  const [items, setItems] = useState<DirectorReport[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [send, setSend] = useState<{ kind: 'DAILY' | 'MONTHLY'; day: string; month: string }>({ kind: 'DAILY', day: today(), month: today().slice(0, 7) });

  const load = useCallback(async (append = false) => {
    setLoading(true); setError('');
    try {
      const before = append && items.length ? items[items.length - 1].createdAt : undefined;
      const data = await directorReportsApi.list({ ...(kind ? { kind } : {}), ...(before ? { before } : {}) });
      setItems(current => append ? [...current, ...data.items] : data.items); setMore(data.more);
    } catch (e: any) { setError(e.response?.data?.message || 'Chargement impossible.'); }
    finally { setLoading(false); }
  }, [kind, items]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [kind]);

  const pdf = async (report: DirectorReport, open: boolean) => {
    setBusy(`${report.id}:${open ? 'open' : 'download'}`); setError('');
    // The tab is opened right away: browsers block a window opened after a network wait.
    const tab = open ? window.open('', '_blank') : null;
    try {
      const url = URL.createObjectURL(await directorReportsApi.pdf(report.id));
      if (tab) tab.location.href = url;
      else { const link = document.createElement('a'); link.href = url; link.download = `rapport-${report.kind === 'MONTHLY' ? 'mensuel' : 'journalier'}-${report.periodKey}.pdf`; link.click(); }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e: any) { tab?.close(); setError(e.response?.data?.message || 'PDF indisponible.'); }
    finally { setBusy(''); }
  };

  const sendNow = async () => {
    setBusy('send'); setError(''); setNotice('');
    try {
      const report = await directorReportsApi.send(send.kind, send.kind === 'DAILY' ? send.day : send.month);
      const sent = report.recipients.filter(row => row.emailStatus === 'SENT').length;
      setNotice(`${report.title} établi. ${sent ? `E-mail envoyé à ${sent} destinataire(s).` : 'Aucun e-mail envoyé : voir le détail ci-dessous.'}`);
      setKind(''); await load();
    } catch (e: any) { setError(e.response?.data?.message || 'Envoi impossible.'); }
    finally { setBusy(''); }
  };

  return <div className="space-y-5">
    <div>
      <h1 className="flex items-center gap-2 text-xl font-bold text-stone-900"><FileChartColumn className="h-6 w-6 text-emerald-700"/>Rapports de la direction</h1>
      <p className="text-sm text-stone-500">Chaque rapport est envoyé par e-mail (PDF joint) et dans les notifications. Tous les rapports restent ici.</p>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

    {canSend && <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <h3 className="text-lg font-bold text-stone-900">Établir un rapport maintenant</h3>
      <p className="mt-1 text-sm text-stone-500">Pour tester l’envoi ou refaire le rapport d’une journée ou d’un mois passé. Il est envoyé tout de suite aux destinataires.</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">Rapport
          <select value={send.kind} onChange={e => setSend({ ...send, kind: e.target.value as 'DAILY' | 'MONTHLY' })} className="mt-1 block rounded-lg border border-stone-300 p-2"><option value="DAILY">Du jour</option><option value="MONTHLY">Du mois</option></select></label>
        {send.kind === 'DAILY'
          ? <label className="text-sm font-semibold">Journée<input type="date" max={today()} value={send.day} onChange={e => setSend({ ...send, day: e.target.value })} className="mt-1 block rounded-lg border border-stone-300 p-2"/></label>
          : <label className="text-sm font-semibold">Mois<input type="month" max={today().slice(0, 7)} value={send.month} onChange={e => setSend({ ...send, month: e.target.value })} className="mt-1 block rounded-lg border border-stone-300 p-2"/></label>}
        <button type="button" onClick={() => void sendNow()} disabled={busy === 'send'} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"><Send className="h-4 w-4"/>{busy === 'send' ? 'Envoi…' : 'Envoyer maintenant'}</button>
      </div>
    </section>}

    <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold text-stone-900">Historique</h3>
        <div className="flex gap-1 rounded-xl bg-stone-100 p-1 text-sm">
          {[['', 'Tous'], ['DAILY', 'Du jour'], ['MONTHLY', 'Du mois']].map(([value, label]) => <button key={value} type="button" onClick={() => setKind(value)} className={`rounded-lg px-3 py-1 font-semibold ${kind === value ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500'}`}>{label}</button>)}
        </div>
      </div>
      {!loading && !items.length && <p className="mt-4 text-sm text-stone-500">Aucun rapport pour le moment. Le premier partira au prochain jour d’école à l’heure prévue.</p>}
      <ul className="mt-3 divide-y divide-stone-100">{items.map(report => {
        const status = emailLabels[report.emailStatus] || emailLabels.PENDING;
        return <li key={report.id} className={`flex flex-wrap items-center gap-3 py-3 ${highlighted === report.id ? 'rounded-xl bg-emerald-50 px-2' : ''}`}>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-stone-900">{report.title}</p>
            <p className="text-xs text-stone-500">{dateTime(report.createdAt)} · {report.trigger === 'AUTO' ? 'envoi automatique' : `envoyé par ${report.actorName}`}</p>
            <p className="text-xs text-stone-500">{report.recipients.map(row => `${row.name}${row.emailStatus ? ` : ${recipientStatus[row.emailStatus] || row.emailStatus}` : ''}`).join(' · ')}</p>
          </div>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${status.className}`}>{status.label}</span>
          <button type="button" onClick={() => void pdf(report, true)} disabled={Boolean(busy)} className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-semibold hover:bg-stone-50 disabled:opacity-50"><Eye className="h-4 w-4"/>Ouvrir</button>
          <button type="button" onClick={() => void pdf(report, false)} disabled={Boolean(busy)} className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-semibold hover:bg-stone-50 disabled:opacity-50"><Download className="h-4 w-4"/>PDF</button>
        </li>;
      })}</ul>
      {loading && <p role="status" className="mt-3 text-sm text-stone-500">Chargement…</p>}
      {more && !loading && <button type="button" onClick={() => void load(true)} className="mt-3 text-sm font-semibold text-emerald-700 hover:underline">Voir les rapports plus anciens</button>}
    </section>

    {canSend && <DirectorReportSettingsPanel editable={isAdmin}/>}
  </div>;
}
