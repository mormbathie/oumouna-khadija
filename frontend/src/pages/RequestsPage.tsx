import { useEffect, useState } from 'react';
import { Check, Clock3, Inbox, Plus, Send, Undo2, UserRound, X } from 'lucide-react';
import { requestsApi, type Contact, type StaffRequest } from '../services/api';
import { useLiveReload } from '../live/LiveContext';

const STATUS: Record<StaffRequest['status'], { label: string; tone: string }> = {
  PENDING: { label: 'En attente', tone: 'bg-amber-100 text-amber-800 border-amber-200' },
  APPROVED: { label: 'Acceptée', tone: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  REJECTED: { label: 'Refusée', tone: 'bg-rose-100 text-rose-800 border-rose-200' },
  CANCELLED: { label: 'Retirée', tone: 'bg-stone-100 text-stone-600 border-stone-200' },
};
const FILTERS = [{ key: 'PENDING', label: 'En attente' }, { key: '', label: 'Toutes' }, { key: 'APPROVED', label: 'Acceptées' }, { key: 'REJECTED', label: 'Refusées' }];
const money = (value: number) => `${value.toLocaleString('fr-FR')} F`;
const errorText = (error: any, fallback: string) => error?.response?.data?.message || fallback;
const date = (value: string) => new Date(value).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Requests: anyone asks the direction or one person (accountant, oustaz, parent…), who accepts or refuses. Teachers and oustaz do not see the parents. */
export function RequestsPage() {
  const [items, setItems] = useState<StaffRequest[]>([]);
  const [kinds, setKinds] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(0);
  const [canDecide, setCanDecide] = useState(false);
  const [filter, setFilter] = useState('PENDING');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ kind: 'OTHER', subject: '', amount: '', message: '', recipientId: '' });
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [sending, setSending] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');

  const load = async (background = false) => {
    try {
      const data = await requestsApi.list(filter);
      setItems(data.items); setKinds(data.kinds); setPending(data.pending); setCanDecide(data.canDecide);
      if (!background) setError('');
      // The staff starts with the form; the direction with the list.
      if (!background && !data.canDecide && !data.items.length && filter === 'PENDING') setFormOpen(true);
    } catch (e) { if (!background) setError(errorText(e, 'Chargement impossible.')); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveReload(() => load(true), ['requests']);
  useEffect(() => { if (formOpen && !contacts) requestsApi.recipients().then(data => setContacts(data.accounts)).catch(() => setContacts([])); }, [formOpen, contacts]);
  // Accounts grouped by role, for the recipient list.
  const contactGroups = (contacts || []).reduce<Record<string, Contact[]>>((groups, contact) => { const key = contact.label || 'Autres'; (groups[key] ||= []).push(contact); return groups; }, {});
  const recipientName = contacts?.find(contact => contact.id === form.recipientId)?.name;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true); setError(''); setNotice('');
    try {
      const created = await requestsApi.create({ ...form, recipientId: form.recipientId || undefined });
      setForm({ kind: 'OTHER', subject: '', amount: '', message: '', recipientId: '' }); setFormOpen(false);
      setNotice(`Demande ${created.number} envoyée à ${created.recipientName || 'la direction'}. Vous serez notifié(e) de la réponse.`);
      if (filter !== 'PENDING' && filter !== '') setFilter('PENDING'); else await load(true);
    } catch (e) { setError(errorText(e, 'Envoi impossible.')); }
    finally { setSending(false); }
  };
  const act = async (id: string, run: () => Promise<StaffRequest>, done: string) => {
    setBusy(id); setError(''); setNotice('');
    try { await run(); setNotice(done); await load(true); }
    catch (e) { setError(errorText(e, 'Action impossible.')); await load(true); }
    finally { setBusy(''); }
  };

  const showAmount = ['DISCOUNT', 'CANCELLATION', 'EXPENSE'].includes(form.kind);
  return <div className="mx-auto max-w-4xl space-y-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 className="flex items-center gap-2 text-2xl font-black text-stone-900"><Inbox className="h-7 w-7 text-amber-700" />Demandes</h2>
        <p className="mt-1 text-sm text-stone-600">{canDecide ? 'Adressez une demande à la direction ou à une personne, et répondez à celles qui vous sont adressées. L’auteur est prévenu de la réponse.' : 'Adressez une demande à la direction ou à une personne (comptabilité, oustaz…). Vous êtes prévenu(e) de la réponse.'}</p>
      </div>
      {!formOpen && <button type="button" onClick={() => setFormOpen(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-amber-700 px-4 font-semibold text-white hover:bg-amber-800"><Plus className="h-5 w-5" />Nouvelle demande</button>}
    </div>

    {formOpen && <form onSubmit={submit} className="space-y-3 rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between"><h3 className="font-bold text-stone-900">Nouvelle demande</h3><button type="button" onClick={() => setFormOpen(false)} aria-label="Fermer le formulaire" className="rounded-lg p-2 text-stone-500 hover:bg-stone-100"><X className="h-5 w-5" /></button></div>
      <label className="block text-sm font-medium">Destinataire<select value={form.recipientId} onChange={e => setForm({ ...form, recipientId: e.target.value })} className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-3">
        <option value="">La direction (directeur ou administrateur)</option>
        {contacts === null && <option disabled>Chargement des personnes…</option>}
        {Object.entries(contactGroups).map(([label, people]) => <optgroup key={label} label={label.charAt(0).toUpperCase() + label.slice(1)}>{people.map(contact => <option key={contact.id} value={contact.id}>{contact.name}</option>)}</optgroup>)}
      </select></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Type<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-3">{Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {showAmount && <label className="text-sm font-medium">Montant (facultatif)<input inputMode="numeric" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value.replace(/[^\d\s]/g, '') })} placeholder="Ex. 10 000" className="mt-1 w-full rounded-lg border border-stone-300 p-3" /></label>}
      </div>
      <label className="block text-sm font-medium">Objet<input required minLength={3} maxLength={120} value={form.subject} onChange={e => setForm({ ...form, subject: e.target.value })} placeholder="Ex. Remise pour la famille Diop" className="mt-1 w-full rounded-lg border border-stone-300 p-3" /></label>
      <label className="block text-sm font-medium">Détails (facultatif)<textarea maxLength={2000} rows={3} value={form.message} onChange={e => setForm({ ...form, message: e.target.value })} placeholder="Élève, facture, raison…" className="mt-1 w-full rounded-lg border border-stone-300 p-3" /></label>
      <button disabled={sending} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-700 px-5 font-semibold text-white disabled:opacity-50"><Send className="h-4 w-4" />{sending ? 'Envoi…' : `Envoyer à ${recipientName || 'la direction'}`}</button>
    </form>}

    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filtrer les demandes">
      {FILTERS.map(item => <button key={item.key} type="button" role="tab" aria-selected={filter === item.key} onClick={() => setFilter(item.key)}
        className={`rounded-full border px-4 py-2 text-sm font-semibold ${filter === item.key ? 'border-amber-700 bg-amber-700 text-white' : 'border-stone-200 bg-white text-stone-600 hover:border-amber-300'}`}>
        {item.label}{item.key === 'PENDING' && pending > 0 && <span className={`ml-2 rounded-full px-2 text-xs ${filter === item.key ? 'bg-white/25' : 'bg-amber-100 text-amber-800'}`}>{pending}</span>}
      </button>)}
    </div>

    {loading ? <p className="p-8 text-center text-sm text-stone-500">Chargement…</p>
      : !items.length ? <p className="rounded-2xl border border-dashed border-stone-300 bg-white/60 p-10 text-center text-sm text-stone-500">{filter === 'PENDING' ? 'Aucune demande en attente.' : 'Aucune demande.'}</p>
      : <ul className="space-y-3">{items.map(item => {
        const status = STATUS[item.status];
        const decidable = Boolean(item.canAnswer);
        return <li key={item.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{kinds[item.kind] || item.kind} · {item.number}</p>
              <h3 className="mt-1 text-base font-bold text-stone-900">{item.subject}</h3>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-stone-500"><Clock3 className="h-3.5 w-3.5" />{item.authorName} · {date(item.createdAt)}</p>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-stone-600"><UserRound className="h-3.5 w-3.5" />À : {item.toMe ? <strong className="text-amber-800">vous</strong> : item.recipientName || 'la direction'}</p>
            </div>
            <div className="flex items-center gap-2">
              {item.amount != null && <span className="rounded-lg bg-stone-100 px-2.5 py-1 text-sm font-bold text-stone-800">{money(item.amount)}</span>}
              <span className={`rounded-full border px-3 py-1 text-xs font-bold ${status.tone}`}>{status.label}</span>
            </div>
          </div>
          {item.message && <p className="mt-3 whitespace-pre-line text-sm text-stone-700">{item.message}</p>}
          {item.decidedByName && item.status !== 'PENDING' && <p className="mt-3 rounded-xl bg-stone-50 p-3 text-sm text-stone-700"><strong>{status.label}</strong> par {item.decidedByName}{item.decidedAt ? ` le ${date(item.decidedAt)}` : ''}{item.decisionNote ? ` — ${item.decisionNote}` : ''}</p>}
          {decidable && <div className="mt-4 space-y-2 border-t border-stone-100 pt-4">
            <label className="block text-sm font-medium">Réponse (obligatoire pour un refus)<textarea rows={2} maxLength={1000} value={notes[item.id] || ''} onChange={e => setNotes({ ...notes, [item.id]: e.target.value })} className="mt-1 w-full rounded-lg border border-stone-300 p-2.5" /></label>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <button type="button" disabled={busy === item.id} onClick={() => act(item.id, () => requestsApi.decide(item.id, 'APPROVED', notes[item.id] || ''), `Demande ${item.number} acceptée.`)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50"><Check className="h-5 w-5" />Accepter</button>
              <button type="button" disabled={busy === item.id} onClick={() => { if (!(notes[item.id] || '').trim()) { setError('Indiquez le motif du refus dans la réponse.'); return; } void act(item.id, () => requestsApi.decide(item.id, 'REJECTED', notes[item.id] || ''), `Demande ${item.number} refusée.`); }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-5 font-semibold text-rose-700 disabled:opacity-50"><X className="h-5 w-5" />Refuser</button>
            </div>
          </div>}
          {item.mine && item.status === 'PENDING' && <button type="button" disabled={busy === item.id} onClick={() => act(item.id, () => requestsApi.cancel(item.id), `Demande ${item.number} retirée.`)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-stone-600 hover:text-rose-700 disabled:opacity-50"><Undo2 className="h-4 w-4" />Retirer ma demande</button>}
        </li>;
      })}</ul>}
  </div>;
}
