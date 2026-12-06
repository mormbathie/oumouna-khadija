import { useEffect, useState } from 'react';
import { AlertTriangle, ArchiveRestore, CheckCircle2, DatabaseBackup, Download, FileUp, HardDrive, History, Loader2, RotateCcw, Save, Server, ShieldAlert, X } from 'lucide-react';
import { backupsApi, type BackupCheck, type BackupList } from '../services/api';

const errorText = async (error: any, fallback: string) => {
  const data = error?.response?.data;
  if (data instanceof Blob) { try { return JSON.parse(await data.text()).message || fallback; } catch { return fallback; } }
  if (error?.code === 'ECONNABORTED') return 'Le serveur met trop de temps à répondre. Rechargez la page dans une minute pour voir le résultat.';
  return (Array.isArray(data?.message) ? data.message.join(' ') : data?.message) || fallback;
};
const when = (value?: string | null) => value ? new Date(value).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }) : '—';
const short = (value?: string | null) => value ? new Date(value).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const size = (bytes: number) => bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(bytes / 1024))} Ko`;
const ROWS: Array<[keyof BackupCheck['backup'], string]> = [['students', 'Élèves'], ['parents', 'Parents'], ['invoices', 'Factures'], ['payments', 'Paiements'], ['grades', 'Notes']];

/** Backups of the school data: keep a copy, download it, and restore one (checked first, undoable). */
export function BackupsPage() {
  const [data, setData] = useState<BackupList | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ confirmation: '', password: '', totp: '' });
  const [undoOpen, setUndoOpen] = useState(false);

  const load = async () => {
    try { setData(await backupsApi.list()); }
    catch (e) { setError(await errorText(e, 'Chargement impossible.')); }
  };
  useEffect(() => { void load(); }, []);

  const act = async (task: string, run: () => Promise<unknown>, done?: string) => {
    setBusy(task); setError(''); setNotice('');
    try { await run(); if (done) setNotice(done); }
    catch (e) { setError(await errorText(e, 'Opération impossible.')); }
    finally { setBusy(''); await load(); }
  };
  const download = (id: string) => act('download-' + id, async () => {
    const blob = await backupsApi.download(id);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `oumouna-khadija-donnees-${id.replace(/^[a-z]+:/, '').replace(/\.sql\.gz$/, '')}.sql.gz`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const restore = () => {
    const pending = data?.pending; if (!pending) return;
    void act('restore', async () => {
      await backupsApi.restore(pending.id, form);
      setForm({ confirmation: '', password: '', totp: '' });
    }, 'Restauration terminée. Les données de la sauvegarde sont en service ; celles d’avant sont conservées et la restauration peut être annulée ci-dessous.');
  };
  const undo = () => void act('undo', async () => { await backupsApi.undo(form); setForm({ confirmation: '', password: '', totp: '' }); setUndoOpen(false); }, 'Restauration annulée : les données d’avant sont revenues.');

  const pending = data?.pending;
  const last = data?.previous[0];
  const working = Boolean(busy) || Boolean(data?.busy);
  return <div className="mx-auto max-w-4xl space-y-5">
    <div>
      <h2 className="flex items-center gap-2 text-2xl font-black text-stone-900"><DatabaseBackup className="h-7 w-7 text-rose-700" />Sauvegardes et restauration</h2>
      <p className="mt-1 text-sm text-stone-600">Les données de l’école sont sauvegardées chaque nuit sur le serveur et copiées, chiffrées, sur Google Drive. Ici, vous pouvez en garder une copie, la télécharger, ou revenir à une sauvegarde.</p>
    </div>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {notice && <p role="status" className="flex gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="h-5 w-5 shrink-0" />{notice}</p>}
    {data?.busy && !busy && <p className="flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><Loader2 className="h-4 w-4 animate-spin" />Opération en cours : {data.busy.toLowerCase()}…</p>}

    {last && !pending && <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
      <h3 className="flex items-center gap-2 font-bold text-amber-950"><History className="h-5 w-5" />Données d’avant la dernière restauration</h3>
      <p className="mt-1 text-sm text-amber-900">{last.reason || 'Restauration'} le {short(last.date)}{last.by ? ` par ${last.by}` : ''}{last.source ? ` — ${last.source}` : ''}. Les données qui étaient en service juste avant sont conservées telles quelles.</p>
      {!undoOpen ? <button type="button" disabled={working} onClick={() => { setUndoOpen(true); setForm({ confirmation: '', password: '', totp: '' }); }} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-500 bg-white px-4 font-semibold text-amber-900 disabled:opacity-50"><RotateCcw className="h-4 w-4" />Revenir aux données d’avant</button>
        : <Confirm word="ANNULER" form={form} setForm={setForm} busy={busy === 'undo'} onCancel={() => setUndoOpen(false)} onConfirm={undo}
          text="Les données actuelles seront remplacées par celles d’avant la restauration. Les données actuelles seront elles aussi conservées." button="Revenir aux données d’avant" />}
    </section>}

    {pending && <section className="space-y-4 rounded-2xl border-2 border-rose-300 bg-white p-5 shadow-sm" data-live-pause="">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">Étape 2 sur 2 — confirmation</p>
          <h3 className="mt-1 text-lg font-bold text-stone-900">Restaurer : {pending.label.toLowerCase()}</h3>
          <p className="text-sm text-stone-600">Sauvegarde du {when(pending.date)}. Elle a été lue et vérifiée ; rien n’a encore changé pour les utilisateurs.</p>
        </div>
        <button type="button" disabled={working} onClick={() => act('cancel', backupsApi.cancel, 'Restauration abandonnée. Rien n’a été modifié.')} aria-label="Abandonner" className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 disabled:opacity-40"><X className="h-5 w-5" /></button>
      </div>
      <div className="overflow-hidden rounded-xl border border-stone-200">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs uppercase text-stone-500"><tr><th className="p-2.5"></th><th className="p-2.5 text-right">Aujourd’hui</th><th className="p-2.5 text-right">Après restauration</th></tr></thead>
          <tbody className="divide-y divide-stone-100">
            {ROWS.map(([key, label]) => { const now = pending.current[key] as number, after = pending.backup[key] as number; return <tr key={key}>
              <td className="p-2.5 font-medium">{label}</td><td className="p-2.5 text-right">{now}</td>
              <td className={`p-2.5 text-right font-bold ${after < now ? 'text-rose-700' : after > now ? 'text-emerald-700' : ''}`}>{after}{after !== now && <span className="ml-1 text-xs font-normal">({after > now ? '+' : ''}{after - now})</span>}</td>
            </tr>; })}
            <tr><td className="p-2.5 font-medium">Dernière saisie</td><td className="p-2.5 text-right">{short(pending.current.lastActivity)}</td><td className="p-2.5 text-right font-bold">{short(pending.backup.lastActivity)}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="flex gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-900"><ShieldAlert className="h-5 w-5 shrink-0" /><span>Tout ce qui a été saisi après le {short(pending.backup.lastActivity)} (paiements, élèves, notes…) disparaîtra des écrans. Une copie des données actuelles est faite juste avant, et vous pourrez revenir en arrière ici même. Les comptes de connexion et les documents joints ne changent pas.</span></p>
      <Confirm word="RESTAURER" form={form} setForm={setForm} busy={busy === 'restore'} onCancel={() => act('cancel', backupsApi.cancel, 'Restauration abandonnée. Rien n’a été modifié.')} onConfirm={restore} text="" button="Restaurer cette sauvegarde" />
    </section>}

    {!pending && <section className="rounded-2xl border border-stone-200 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-stone-100 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div><h3 className="font-bold text-stone-900">Sauvegardes disponibles</h3><p className="text-sm text-stone-500">Choisissez « Restaurer » : la sauvegarde est d’abord vérifiée et comparée, sans rien changer.</p></div>
        <button type="button" disabled={working} onClick={() => act('point', backupsApi.createPoint, 'Copie des données enregistrée.')} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-stone-300 px-4 text-sm font-semibold text-stone-700 disabled:opacity-50">{busy === 'point' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Faire une copie maintenant</button>
      </div>
      {!data ? <p className="p-8 text-center text-sm text-stone-500">Chargement…</p> : <ul className="divide-y divide-stone-100">
        {data.backups.map(item => <li key={item.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.source === 'server' ? 'bg-sky-50 text-sky-700' : 'bg-stone-100 text-stone-600'}`}>{item.source === 'server' ? <Server className="h-5 w-5" /> : <HardDrive className="h-5 w-5" />}</span>
          <span className="min-w-0 flex-1"><span className="block font-semibold text-stone-900">{when(item.date)}</span><span className="text-xs text-stone-500">{item.label} · {size(item.size)}</span></span>
          <span className="flex gap-2">
            <button type="button" disabled={working} onClick={() => download(item.id)} title="Télécharger" aria-label={`Télécharger la sauvegarde du ${short(item.date)}`} className="rounded-lg border border-stone-200 p-2.5 text-stone-600 hover:bg-stone-50 disabled:opacity-40">{busy === 'download-' + item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}</button>
            <button type="button" disabled={working} onClick={() => act('prepare-' + item.id, () => backupsApi.prepare(item.id))} className="inline-flex items-center gap-2 rounded-lg bg-rose-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy === 'prepare-' + item.id ? <><Loader2 className="h-4 w-4 animate-spin" />Vérification…</> : <><ArchiveRestore className="h-4 w-4" />Restaurer</>}</button>
          </span>
        </li>)}
        {!data.backups.length && <li className="p-8 text-center text-sm text-stone-500">Aucune sauvegarde disponible ici pour le moment.</li>}
      </ul>}
      <div className="border-t border-stone-100 p-5">
        <input id="backup-file" type="file" accept=".gz,.sql" className="sr-only" disabled={working} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void act('upload', () => backupsApi.prepareUpload(file)); }} />
        <label htmlFor="backup-file" className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-stone-400 px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50 ${working ? 'pointer-events-none opacity-50' : ''}`}>{busy === 'upload' ? <><Loader2 className="h-4 w-4 animate-spin" />Envoi et vérification…</> : <><FileUp className="h-4 w-4" />Restaurer depuis un fichier (.sql.gz)</>}</label>
        <p className="mt-2 text-xs text-stone-500">Un fichier téléchargé ici auparavant, ou la copie « postgres.sql.gz » d’une sauvegarde du serveur. 100 Mo au plus.</p>
        {data && !data.serverAvailable && <p className="mt-2 text-xs text-stone-500">Les sauvegardes automatiques du serveur ne sont pas accessibles depuis cette installation.</p>}
      </div>
    </section>}
    {!pending && <p className="flex gap-2 text-xs text-stone-500"><AlertTriangle className="h-4 w-4 shrink-0" />Une restauration ne touche ni les comptes de connexion (identifiants, mots de passe) ni les documents joints. Seul l’administrateur peut restaurer.</p>}
  </div>;
}

function Confirm({ word, form, setForm, busy, onCancel, onConfirm, text, button }: { word: string; form: { confirmation: string; password: string; totp: string }; setForm: (value: { confirmation: string; password: string; totp: string }) => void; busy: boolean; onCancel: () => void; onConfirm: () => void; text: string; button: string }) {
  const ready = form.confirmation.trim().toUpperCase() === word && form.password.length > 0;
  return <form onSubmit={event => { event.preventDefault(); if (ready) onConfirm(); }} className="mt-3 space-y-3">
    {text && <p className="text-sm text-stone-700">{text}</p>}
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm font-medium">Tapez <strong>{word}</strong><input autoComplete="off" value={form.confirmation} onChange={e => setForm({ ...form, confirmation: e.target.value })} className="mt-1 w-full rounded-lg border border-stone-300 p-2.5 uppercase" /></label>
      <label className="text-sm font-medium">Votre mot de passe<input type="password" autoComplete="current-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} className="mt-1 w-full rounded-lg border border-stone-300 p-2.5" /></label>
      <label className="text-sm font-medium">Code de validation <span className="font-normal text-stone-500">(si activé)</span><input inputMode="numeric" autoComplete="one-time-code" value={form.totp} onChange={e => setForm({ ...form, totp: e.target.value.replace(/\D/g, '').slice(0, 6) })} className="mt-1 w-full rounded-lg border border-stone-300 p-2.5" /></label>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={onCancel} disabled={busy} className="min-h-11 rounded-xl border border-stone-300 px-4 text-sm font-semibold text-stone-700 disabled:opacity-50">Abandonner</button>
      <button type="submit" disabled={busy || !ready} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-rose-700 px-5 text-sm font-semibold text-white disabled:opacity-50">{busy ? <><Loader2 className="h-4 w-4 animate-spin" />En cours… ne fermez pas la page</> : <><ArchiveRestore className="h-4 w-4" />{button}</>}</button>
    </div>
  </form>;
}
