import { useEffect, useState } from 'react';
import { CheckCircle2, Mail, Send, X, XCircle } from 'lucide-react';
import { usersApi } from '../services/api';

type Recipient = { id: string; username: string; name: string; email: string | null; parent: boolean };
type Outcome = { status: 'sent' | 'failed'; message?: string };
const errorText = (error: any) => error?.response?.data?.message || 'Envoi impossible.';

/** Sends every account its own username by e-mail, one after the other, with a visible result for each. */
export function UsernameMailing({ onClose }: { onClose: () => void }) {
  const [recipients, setRecipients] = useState<Recipient[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [sending, setSending] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    usersApi.usernameRecipients().then(list => { setRecipients(list); setChosen(new Set(list.filter(item => item.email).map(item => item.id))); })
      .catch(e => setError(errorText(e)));
  }, []);

  const reachable = (recipients || []).filter(item => item.email);
  const unreachable = (recipients || []).filter(item => !item.email);
  const done = Object.keys(outcomes).length;
  const sent = Object.values(outcomes).filter(item => item.status === 'sent').length;
  const toggle = (id: string) => { const next = new Set(chosen); if (next.has(id)) next.delete(id); else next.add(id); setChosen(next); };

  const send = async () => {
    const list = reachable.filter(item => chosen.has(item.id));
    if (!list.length || !window.confirm(`Envoyer à ${list.length} personne(s) un e-mail avec son nom d’utilisateur ?`)) return;
    setSending(true); setOutcomes({}); setFinished(false); setError('');
    for (const item of list) {
      try { await usersApi.sendUsername(item.id); setOutcomes(current => ({ ...current, [item.id]: { status: 'sent' } })); }
      catch (e) { setOutcomes(current => ({ ...current, [item.id]: { status: 'failed', message: errorText(e) } })); }
    }
    setSending(false); setFinished(true);
  };

  const total = reachable.filter(item => chosen.has(item.id)).length;
  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="username-mailing-title">
    <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-2xl">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
        <div>
          <h3 id="username-mailing-title" className="flex items-center gap-2 font-bold text-slate-900"><Mail className="h-5 w-5 text-amber-700" />Envoyer à chacun son nom d’utilisateur</h3>
          <p className="mt-1 text-sm text-slate-500">Chaque personne reçoit un e-mail avec son propre nom d’utilisateur et l’adresse de connexion. Aucun mot de passe n’est envoyé.</p>
        </div>
        <button type="button" onClick={onClose} disabled={sending} aria-label="Fermer" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"><X className="h-5 w-5" /></button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {!recipients && !error && <p className="p-6 text-center text-sm text-slate-500">Chargement des comptes…</p>}
        {recipients && <>
          {(sending || finished) && <div role="status" className="rounded-xl bg-slate-50 p-3 text-sm">
            <div className="mb-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-amber-600 transition-all" style={{ width: `${total ? Math.round(done / total * 100) : 0}%` }} /></div>
            {sending ? `Envoi en cours : ${done} / ${total}… Gardez cette fenêtre ouverte.` : `Terminé : ${sent} e-mail(s) envoyé(s)${done - sent ? `, ${done - sent} en échec` : ''}.`}
          </div>}
          <div>
            <div className="mb-2 flex items-center justify-between text-sm"><strong>{reachable.length} compte(s) avec une adresse e-mail</strong>
              {!sending && <button type="button" className="text-xs font-semibold text-amber-800 hover:underline" onClick={() => setChosen(chosen.size === reachable.length ? new Set() : new Set(reachable.map(item => item.id)))}>{chosen.size === reachable.length ? 'Tout décocher' : 'Tout cocher'}</button>}
            </div>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{reachable.map(item => { const outcome = outcomes[item.id]; return <li key={item.id} className="flex items-center gap-3 p-2.5 text-sm">
              <input type="checkbox" aria-label={`Envoyer à ${item.name}`} checked={chosen.has(item.id)} disabled={sending} onChange={() => toggle(item.id)} />
              <span className="min-w-0 flex-1"><span className="font-medium text-slate-800">{item.name}</span>{item.parent && <span className="ml-1.5 rounded-full bg-amber-50 px-1.5 text-[10px] font-semibold text-amber-800">parent</span>}
                <span className="block truncate text-xs text-slate-500">{item.username} → {item.email}</span>
                {outcome?.status === 'failed' && <span className="block text-xs text-rose-700">{outcome.message}</span>}</span>
              {outcome?.status === 'sent' && <CheckCircle2 aria-label="Envoyé" className="h-5 w-5 shrink-0 text-emerald-600" />}
              {outcome?.status === 'failed' && <XCircle aria-label="Échec" className="h-5 w-5 shrink-0 text-rose-600" />}
            </li>; })}</ul>
          </div>
          {unreachable.length > 0 && <details className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            <summary className="cursor-pointer font-semibold">{unreachable.length} compte(s) sans adresse e-mail : à prévenir autrement (WhatsApp, en main propre)</summary>
            <ul className="mt-2 space-y-0.5 text-xs">{unreachable.map(item => <li key={item.id}>{item.name} — <span className="font-mono">{item.username}</span></li>)}</ul>
          </details>}
        </>}
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 p-4">
        <button type="button" onClick={onClose} disabled={sending} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-40">{finished ? 'Fermer' : 'Annuler'}</button>
        {!finished && <button type="button" onClick={send} disabled={sending || !total} className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Send className="h-4 w-4" />{sending ? 'Envoi…' : `Envoyer à ${total} personne(s)`}</button>}
      </div>
    </div>
  </div>;
}
