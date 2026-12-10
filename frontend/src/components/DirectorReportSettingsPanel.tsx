import { useEffect, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { directorReportsApi, type DirectorReportSettings, type DirectorReportSettingsView } from '../services/api';

const roleLabels: Record<string, string> = { DIRECTEUR: 'Directeur', ADMIN: 'Administrateur', COMPTABLE: 'Comptable' };
const when = (value: string | null) => {
  if (!value) return 'désactivé';
  const [day, time] = value.split(' ');
  return `${new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))} à ${time.replace(':', 'h')}`;
};

/** Sending of the director's reports: what, when and to whom. Only the administrator can change it. */
export function DirectorReportSettingsPanel({ editable }: { editable: boolean }) {
  const [view, setView] = useState<DirectorReportSettingsView | null>(null);
  const [form, setForm] = useState<DirectorReportSettings | null>(null);
  const [emails, setEmails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const apply = (data: DirectorReportSettingsView) => { setView(data); setForm(data.settings); setEmails(data.settings.extraEmails.join('\n')); };
  useEffect(() => { directorReportsApi.settings().then(apply).catch(e => setError(e.response?.data?.message || 'Chargement impossible.')); }, []);

  const save = async () => {
    if (!form) return;
    setBusy(true); setError(''); setNotice('');
    try {
      apply(await directorReportsApi.saveSettings({ ...form, extraEmails: emails.split(/[\s,;]+/).map(email => email.trim()).filter(Boolean) }));
      setNotice('Réglages enregistrés.');
    } catch (e: any) { setError(e.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  };

  if (!form || !view) return <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">{error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : <p className="text-sm text-stone-500">Chargement…</p>}</section>;
  const set = (patch: Partial<DirectorReportSettings>) => setForm({ ...form, ...patch });
  const toggleRole = (role: string) => set({ roles: form.roles.includes(role) ? form.roles.filter(item => item !== role) : [...form.roles, role] });

  return <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
    <h3 className="flex items-center gap-2 text-lg font-bold text-stone-900"><Clock3 className="h-5 w-5 text-emerald-600"/>Envoi automatique des rapports</h3>
    <p className="mt-1 text-sm text-stone-500">Rapport du jour chaque jour d’école, rapport du mois le dernier jour d’école du mois. Pas d’envoi le week-end, les jours fériés et en dehors de l’année scolaire.</p>
    {!view.mailConfigured && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">L’adresse e-mail d’envoi de l’école n’est pas configurée : les rapports arrivent seulement dans les notifications et sur cette page.</p>}
    {error && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <fieldset className="space-y-2" disabled={!editable || busy}>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-emerald-600" checked={form.daily} onChange={e => set({ daily: e.target.checked })}/>Rapport du jour</label>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-emerald-600" checked={form.monthly} onChange={e => set({ monthly: e.target.checked })}/>Rapport du mois</label>
        <label className="block text-sm font-semibold">Heure d’envoi
          <input type="time" value={form.time} onChange={e => set({ time: e.target.value })} className="mt-1 block rounded-lg border border-stone-300 p-2"/></label>
      </fieldset>
      <fieldset className="space-y-2" disabled={!editable || busy}>
        <p className="text-sm font-semibold">Destinataires</p>
        {view.roles.map(role => <label key={role} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-emerald-600" checked={form.roles.includes(role)} onChange={() => toggleRole(role)}/>{roleLabels[role] || role}</label>)}
        <label className="block text-sm font-semibold">Autres adresses e-mail (une par ligne)
          <textarea value={emails} onChange={e => setEmails(e.target.value)} rows={2} className="mt-1 block w-full rounded-lg border border-stone-300 p-2 text-sm" placeholder="exemple@gmail.com"/></label>
      </fieldset>
    </div>
    <div className="mt-4 rounded-xl bg-stone-50 p-3 text-sm text-stone-700">
      <p><strong>Prochain rapport du jour :</strong> {when(view.next.daily)}</p>
      <p><strong>Prochain rapport du mois :</strong> {when(view.next.monthly)}</p>
      <p className="mt-1"><strong>Reçu par :</strong> {view.recipients.length ? view.recipients.map(row => `${row.name}${row.email ? ` (${row.email})` : ' (pas d’adresse e-mail : notifications seulement)'}`).join(', ') : 'personne'}</p>
    </div>
    {editable && <button type="button" onClick={() => void save()} disabled={busy} className="mt-4 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">{busy ? 'Enregistrement…' : 'Enregistrer les réglages'}</button>}
  </section>;
}
