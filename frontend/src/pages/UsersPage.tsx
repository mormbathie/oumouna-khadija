import { t, roleLabel } from "../i18n/index";
import { useLiveReload } from '../live/LiveContext';
import React, { useCallback, useEffect, useState } from 'react';
import { AtSign, KeyRound, LockKeyholeOpen, LogOut, Mail, Pencil, Plus, RefreshCw, ShieldCheck, ShieldOff, Trash2, UserCog, X } from 'lucide-react';
import { UsernameMailing } from '../components/UsernameMailing';
import { parentsApi, usersApi } from '../services/api';
import { quranCircles as allCircles } from '../config/quranCircles';
import { useAuth } from '../auth/AuthContext';

interface ManagedUser {
  id: string;
  username: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  enabled: boolean;
  roles: string[];
  phone?: string;
  parentId?: string | null;
  parentName?: string | null;
  quranCircles?: string[];
}

type RoleForm = { roles: string[]; phone: string; parentId: string; quranCircles: string[] };

/** Several roles can be ticked: a person can be accountant, teacher and parent at the same time. */
/** Phone digits without spaces nor country code: "+221 77 416 38 21" → "774163821". */
const localDigits = (value: unknown) => String(value || '').replace(/\D/g, '').replace(/^(00)?221/, '');

function RoleFields({ value, onChange, lockAdmin }: { value: RoleForm; onChange: (next: RoleForm) => void; lockAdmin?: boolean }) {
  const [parents, setParents] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const isParent = value.roles.includes('PARENT');
  // Without a search, the parent records carrying the account's phone number are proposed.
  const phoneDigits = localDigits(value.phone);
  const term = search.trim() || (phoneDigits.length >= 9 ? phoneDigits : '');
  useEffect(() => {
    if (!isParent) return;
    const timer = setTimeout(() => { parentsApi.getAll(term || undefined).then(rows => setParents(Array.isArray(rows) ? rows.slice(0, 50) : [])).catch(() => setParents([])); }, 250);
    return () => clearTimeout(timer);
  }, [isParent, term]);
  // One record with exactly this number: it is chosen (it can still be changed).
  const samePhone = phoneDigits.length >= 9 ? parents.filter(parent => localDigits(parent.phone) === phoneDigits || localDigits(parent.whatsappPhone) === phoneDigits) : [];
  useEffect(() => {
    if (isParent && !value.parentId && !search.trim() && samePhone.length === 1) onChange({ ...value, parentId: samePhone[0].id });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isParent, value.parentId, search, samePhone.length === 1 ? samePhone[0].id : '']);
  const toggle = (role: string) => onChange({ ...value, roles: value.roles.includes(role) ? value.roles.filter(item => item !== role) : [...value.roles, role] });
  return <div className="space-y-3 sm:col-span-2">
    <fieldset><legend className="text-xs font-medium text-slate-700">Rôles * <span className="font-normal text-slate-500">(cochez-en un ou plusieurs)</span></legend>
      <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">{roleOptions.map(option => {
        const locked = lockAdmin && option.value === 'ADMIN';
        return <label key={option.value} className={`flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2 text-sm ${value.roles.includes(option.value) ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-slate-200 text-slate-700'}`}>
          <input type="checkbox" disabled={locked} checked={value.roles.includes(option.value)} onChange={() => toggle(option.value)} className="h-4 w-4 accent-amber-600" />{option.label}</label>;
      })}</div>
    </fieldset>
    <label className="block text-xs font-medium text-slate-700">Téléphone <span className="font-normal text-slate-500">(permet aussi de se connecter avec ce numéro)</span><input inputMode="tel" value={value.phone} onChange={e => onChange({ ...value, phone: e.target.value })} placeholder="77 123 45 67" className="mt-1 w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></label>
    {isParent && <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
      <p className="text-xs font-medium text-slate-700">Fiche parent liée <span className="font-normal text-slate-500">(pour voir ses enfants dans le portail parent)</span></p>
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher par prénom et nom, ou téléphone…" className="mt-2 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm" />
      {!search.trim() && phoneDigits.length >= 9 && <p className="mt-1 text-[11px] text-slate-500">{samePhone.length ? `Fiche${samePhone.length > 1 ? 's' : ''} avec le numéro ${value.phone} proposée${samePhone.length > 1 ? 's' : ''} ci-dessous.` : `Aucune fiche parent avec le numéro ${value.phone} : cherchez par nom.`}</p>}
      <select value={value.parentId} onChange={e => onChange({ ...value, parentId: e.target.value })} className="mt-2 w-full rounded-lg border border-slate-200 bg-white p-2.5 text-sm">
        <option value="">— Aucune fiche liée —</option>
        {value.parentId && !parents.some(parent => parent.id === value.parentId) && <option value={value.parentId}>Fiche actuelle</option>}
        {parents.map(parent => <option key={parent.id} value={parent.id}>{parent.firstName} {parent.lastName} · {parent.phone}{parent.students?.length ? ` · ${parent.students.map((child: any) => child.firstName).join(', ')}` : ''}</option>)}
      </select>
    </div>}
    {value.roles.includes('OUSTAZ') && <fieldset className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
      <legend className="px-1 text-xs font-medium text-slate-700">Halkhas de cet oustaz <span className="font-normal text-slate-500">(il voit leurs élèves et suit leur mémorisation)</span></legend>
      <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">{allCircles.map(circle => <label key={circle} className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <input type="checkbox" checked={value.quranCircles.includes(circle)} onChange={() => onChange({ ...value, quranCircles: value.quranCircles.includes(circle) ? value.quranCircles.filter(item => item !== circle) : [...value.quranCircles, circle] })} className="h-4 w-4 accent-emerald-600" />
        <span dir="rtl" className="flex-1 text-right">{circle}</span></label>)}</div>
    </fieldset>}
  </div>;
}

const emptyForm = { username: '', email: '', firstName: '', lastName: '', roles: ['ENSEIGNANT'], phone: '', parentId: '', quranCircles: [] as string[] };
const roleOptions = [
  { value: 'ADMIN', label: t("Administrateur") },
  { value: 'DIRECTEUR', label: t("Directeur") },
  { value: 'COMPTABLE', label: t("Comptable") },
  { value: 'ENSEIGNANT', label: t("Enseignant") },
  { value: 'PARENT', label: 'Parent' },
  { value: 'CONTROLEUR_PRESENCE', label: t("Attendance officer") },
  { value: 'SURVEILLANT_INTERNAT', label: t("Boarding supervisor") },
  { value: 'OUSTAZ', label: 'Oustaz de l’internat (halkhas)' },
  { value: 'ASSOCIATION_PARENTS', label: 'Association des parents (APE)' },
];

function errorMessage(error: any) {
  const message = error?.response?.data?.message;
  return Array.isArray(message) ? message.join(', ') : message || error?.message || t("An error occurred.");
}

export const UsersPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  // Account created without e-mail: its temporary password, shown once to the administrator.
  const [access, setAccess] = useState<{ name: string; username: string; phone: string; password: string } | null>(null);
  const [resetUser, setResetUser] = useState<ManagedUser | null>(null);
  const [mailingOpen, setMailingOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState('');
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [editForm, setEditForm] = useState({ email: '', firstName: '', lastName: '', roles: ['ENSEIGNANT'] as string[], phone: '', parentId: '', quranCircles: [] as string[] });

  const loadUsers = useCallback(async (background = false) => {
    if (!background) { setLoading(true); setError(''); }
    try {
      setUsers(await usersApi.getAll());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadUsers(); }, [loadUsers]);
  useLiveReload(() => loadUsers(true), ['users', 'parents']);

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      if (!form.roles.length) throw new Error('Cochez au moins un rôle.');
      const created = await usersApi.create({ ...form, parentId: form.parentId || null });
      setModalOpen(false);
      setForm(emptyForm);
      if (created?.temporaryPassword) {
        setAccess({ name: `${form.firstName} ${form.lastName}`.trim(), username: form.username, phone: form.phone, password: created.temporaryPassword });
        await loadUsers();
        return;
      }
      setSuccess(created?.usernameSent
        ? `Compte créé. ${form.email} a reçu son nom d’utilisateur (${form.username}) et un lien pour activer le compte et choisir son mot de passe.`
        : `Compte créé. Un lien d’activation a été envoyé ; l’e-mail avec le nom d’utilisateur n’a pas pu partir : communiquez « ${form.username} » vous-même.`);
      await loadUsers();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleUser = async (managedUser: ManagedUser) => {
    setError('');
    setSuccess('');
    try {
      await usersApi.setEnabled(managedUser.id, !managedUser.enabled);
      setSuccess(t("The account {0} is now {1}.", [managedUser.username, managedUser.enabled ? 'disabled' : 'enabled']));
      await loadUsers();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const deleteUser = async (managedUser: ManagedUser) => {
    if (!window.confirm(t("Permanently delete the account for {0}?", [managedUser.username]))) return;
    setError('');
    setSuccess('');
    try {
      await usersApi.delete(managedUser.id);
      setSuccess(t("The account {0} was deleted.", [managedUser.username]));
      await loadUsers();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const submitReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resetUser) return;
    setSaving(true);
    setError('');
    try {
      await usersApi.resetPassword(resetUser.id, resetPassword);
      setSuccess(t("A new password was set for {0}. Ask the user to change it after signing in.", [resetUser.username]));
      setResetUser(null);
      setResetPassword('');
    } catch (err) {
      setError(errorMessage(err));
    } finally { setSaving(false); }
  };

  const sendPasswordLink = async (managedUser: ManagedUser) => {
    setError(''); setSuccess('');
    try { await usersApi.sendPasswordReset(managedUser.id); setSuccess(`Lien de changement de mot de passe envoyé à ${managedUser.email}.`); }
    catch (err) { setError(errorMessage(err)); }
  };

  const sendUsername = async (managedUser: ManagedUser) => {
    setError(''); setSuccess('');
    try { const result = await usersApi.sendUsername(managedUser.id); setSuccess(`Nom d’utilisateur « ${result.username} » envoyé à ${result.email}.`); }
    catch (err) { setError(errorMessage(err)); }
  };

  const resetPin = async (managedUser: ManagedUser) => {
    if (!window.confirm(`Réinitialiser le code de déverrouillage de ${managedUser.username} ? Il choisira un nouveau code à sa prochaine ouverture de l’application.`)) return;
    setError(''); setSuccess('');
    try {
      const result = await usersApi.resetPin(managedUser.id);
      setSuccess(result.reset ? `Code de ${managedUser.username} réinitialisé : il en choisira un nouveau à sa prochaine ouverture de l’application.` : `${managedUser.username} n’avait pas encore de code.`);
    } catch (err) { setError(errorMessage(err)); }
  };

  const logoutUser = async (managedUser: ManagedUser) => {
    if (!window.confirm(`Déconnecter ${managedUser.username} de tous ses appareils ?`)) return;
    setError(''); setSuccess('');
    try {
      const result = await usersApi.logout(managedUser.id);
      setSuccess(result.sessions ? `${managedUser.username} a été déconnecté (${result.sessions} session${result.sessions > 1 ? 's' : ''} fermée${result.sessions > 1 ? 's' : ''}).` : `${managedUser.username} n’avait aucune session ouverte.`);
    } catch (err) { setError(errorMessage(err)); }
  };

  const openEdit = (managedUser: ManagedUser) => {
    setEditingUser(managedUser);
    setEditForm({ email: managedUser.email, firstName: managedUser.firstName, lastName: managedUser.lastName, roles: managedUser.roles.length ? managedUser.roles : ['ENSEIGNANT'], phone: managedUser.phone || '', parentId: managedUser.parentId || '', quranCircles: managedUser.quranCircles || [] });
    setError('');
  };

  const submitEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingUser) return;
    setSaving(true);
    setError('');
    try {
      if (!editForm.roles.length) throw new Error('Cochez au moins un rôle.');
      await usersApi.update(editingUser.id, { ...editForm, parentId: editForm.parentId || null });
      setEditingUser(null);
      setSuccess(t("The account {0} was updated.", [editingUser.username]));
      await loadUsers();
    } catch (err) { setError(errorMessage(err)); }
    finally { setSaving(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800">{t("User Management")}</h2>
          <p className="text-xs text-slate-500">{t("Manage user accounts and roles")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => void loadUsers()} disabled={loading} className="inline-flex items-center gap-2 bg-white border border-slate-200 text-slate-700 px-3 py-2.5 rounded-xl text-sm hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> {t("Refresh")}</button>
          <button onClick={() => setMailingOpen(true)} className="inline-flex items-center gap-2 bg-white border border-slate-200 text-slate-700 px-3 py-2.5 rounded-xl text-sm hover:bg-slate-50">
            <Mail className="w-4 h-4" /> Envoyer les noms d’utilisateur</button>
          <button onClick={() => { setError(''); setModalOpen(true); }} className="inline-flex items-center gap-2 bg-amber-600 hover:bg-amber-700 text-white px-4 py-2.5 rounded-xl text-sm font-medium">
            <Plus className="w-4 h-4" /> {t("Create a user")}</button>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
      {success && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{success}</div>}
      {access && <div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900">
        <div className="flex items-start justify-between gap-3"><p className="font-bold">Compte créé pour {access.name} (sans e-mail)</p><button type="button" onClick={() => setAccess(null)} aria-label={t("Close")} className="rounded-lg p-1 hover:bg-emerald-100"><X className="h-4 w-4" /></button></div>
        <p className="mt-2">Communiquez-lui ces informations (de vive voix ou par WhatsApp). Le mot de passe n’est affiché qu’une fois.</p>
        <ul className="mt-2 space-y-1">
          <li>Identifiant : <strong>{access.username}</strong>{access.phone && <> ou son numéro <strong>{access.phone}</strong></>}</li>
          <li>Mot de passe provisoire : <strong className="font-mono text-base">{access.password}</strong></li>
        </ul>
        <p className="mt-2 text-xs">À la première connexion, la personne choisit son propre mot de passe. Sans e-mail, elle ne pourra pas le réinitialiser seule : en cas d’oubli, utilisez « Nouveau mot de passe » dans la liste.</p>
      </div>}

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-800"><UserCog className="w-4 h-4 text-amber-700" /> {t("User accounts")}</div>
          <span className="text-xs text-slate-500">{users.length} {t("user(s)")}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-100/60 border-b border-slate-200 text-slate-600 text-xs uppercase tracking-wider">
              <tr><th className="px-5 py-3">{t("User")}</th><th className="px-4 py-3">{t("E-mail")}</th><th className="px-4 py-3">{t("Role(s)")}</th><th className="px-4 py-3">{t("Status")}</th><th className="px-5 py-3 text-right">{t("Actions")}</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={5} className="p-8 text-center text-slate-500">{t("Loading accounts…")}</td></tr>
              ) : users.length === 0 ? (
                <tr><td colSpan={5} className="p-8 text-center text-slate-500">{t("No users found.")}</td></tr>
              ) : users.map((managedUser) => {
                const isCurrentUser = managedUser.id === currentUser?.userId;
                return (
                  <tr key={managedUser.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <div className="font-semibold text-slate-800">{managedUser.firstName} {managedUser.lastName}</div>
                      <div className="text-xs text-slate-500">{managedUser.username}{isCurrentUser ? t(" · You") : ''}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{managedUser.email || '—'}{managedUser.email ? <span className={`mt-1 block text-[11px] font-medium ${managedUser.emailVerified ? 'text-amber-700' : 'text-amber-700'}`}>{managedUser.emailVerified ? t("Verified email") : t("Unverified email")}</span> : <span className="mt-1 block text-[11px] font-medium text-slate-500">Sans e-mail : connexion par identifiant{managedUser.phone ? ' ou téléphone' : ''}</span>}</td>
                    <td className="px-4 py-3"><div className="flex flex-wrap gap-1">
                      {managedUser.roles.length ? managedUser.roles.map((role) => <span key={role} className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">{roleLabel(role)}</span>) : <span className="text-xs text-slate-400">{t("No application role")}</span>}
                    </div>{managedUser.phone && <p className="mt-1 text-[11px] text-slate-500">{managedUser.phone}</p>}{managedUser.parentName && <p className="mt-1 text-[11px] text-amber-700">Parent : {managedUser.parentName}</p>}{managedUser.quranCircles?.length ? <p className="mt-1 text-[11px] text-emerald-700" dir="rtl">{managedUser.quranCircles.join(' · ')}</p> : null}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${managedUser.enabled ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'}`}>
                        {managedUser.enabled ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
                        {managedUser.enabled ? t("Active") : t("Disabled")}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-2">
                        <button onClick={() => openEdit(managedUser)} title={t("Edit account")} aria-label={t("Edit {0}", [managedUser.username])} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => void sendUsername(managedUser)} disabled={!managedUser.email} title="Envoyer son nom d’utilisateur par e-mail" aria-label={`Envoyer son nom d’utilisateur à ${managedUser.username}`} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-40"><AtSign className="h-4 w-4" /></button>
                        <button onClick={() => void sendPasswordLink(managedUser)} disabled={!managedUser.email} title={managedUser.email ? 'Envoyer un lien de changement de mot de passe' : 'Sans e-mail : utilisez « Nouveau mot de passe »'} aria-label={t("Reset password for {0}", [managedUser.username])} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-40"><KeyRound className="h-4 w-4" /></button>
                        <button onClick={() => void resetPin(managedUser)} title="Réinitialiser le code de déverrouillage (code PIN oublié)" aria-label={`Réinitialiser le code de ${managedUser.username}`} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"><LockKeyholeOpen className="h-4 w-4" /></button>
                        <button onClick={() => void logoutUser(managedUser)} disabled={isCurrentUser} title="Déconnecter de tous les appareils" aria-label={`Déconnecter ${managedUser.username}`} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-40"><LogOut className="h-4 w-4" /></button>
                        <button onClick={() => void toggleUser(managedUser)} disabled={isCurrentUser && managedUser.enabled}
                          title={managedUser.enabled ? t("Disable") : t("Enable")}
                          className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-40" aria-label={`${managedUser.enabled ? t("Disable") : t("Enable")} ${managedUser.username}`}>
                          {managedUser.enabled ? <ShieldOff className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                        </button>
                        <button onClick={() => void deleteUser(managedUser)} disabled={isCurrentUser}
                          title={t("Delete")} className="rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50 disabled:opacity-40" aria-label={t("Delete {0}", [managedUser.username])}>
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {mailingOpen && <UsernameMailing onClose={() => setMailingOpen(false)} />}

      {resetUser && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4">
        <form onSubmit={submitReset} className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
          <h3 className="font-bold text-slate-900">{t("Password for")}{resetUser.username}</h3>
          <p className="mt-1 text-sm text-slate-500">{t("Give the new password to the user and ask them to change it after signing in.")}</p>
          <label className="mt-4 block text-sm font-medium text-slate-700">{t("Temporary password")}<input required minLength={8} type="password" autoComplete="new-password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 p-3" /></label>
          {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setResetUser(null)} className="rounded-lg border px-4 py-2 text-sm">{t("Cancel")}</button><button disabled={saving} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? t("Saving…") : t("Save")}</button></div>
        </form>
      </div>}

      {editingUser && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4">
        <form onSubmit={submitEdit} className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
          <div className="flex items-center justify-between"><h3 className="font-bold text-slate-900">{t("Edit")}{editingUser.username}</h3><button type="button" onClick={() => setEditingUser(null)} aria-label={t("Close")} className="rounded-lg p-2 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
          <label className="block text-sm font-medium text-slate-700">{t("First name")}<input required value={editForm.firstName} onChange={(event) => setEditForm({ ...editForm, firstName: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-3" /></label>
          <label className="block text-sm font-medium text-slate-700">{t("Last name")}<input required value={editForm.lastName} onChange={(event) => setEditForm({ ...editForm, lastName: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-3" /></label>
          <label className="block text-sm font-medium text-slate-700">{t("E-mail")} <span className="font-normal text-slate-500">(facultative : permet de réinitialiser seul son mot de passe)</span><input type="email" value={editForm.email} onChange={(event) => setEditForm({ ...editForm, email: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-3" /></label>
          <RoleFields value={editForm} onChange={next => setEditForm({ ...editForm, ...next })} lockAdmin={editingUser.id === currentUser?.userId} />
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditingUser(null)} className="rounded-lg border px-4 py-2 text-sm">{t("Cancel")}</button><button disabled={saving} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? t("Saving…") : t("Save")}</button></div>
        </form>
      </div>}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div><h3 className="font-bold text-slate-800">{t("Create a user")}</h3><p className="text-xs text-slate-500 mt-1">{t("The account will be created for the school.")}</p></div>
              <button onClick={() => setModalOpen(false)} aria-label={t("Close")} className="p-2 text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={createUser} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="text-xs font-medium text-slate-700">{t("Username *")}<input required autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></label>
                <label className="text-xs font-medium text-slate-700">Adresse e-mail <span className="font-normal text-slate-500">(facultative)</span><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></label>
                <label className="text-xs font-medium text-slate-700">{t("First name *")}<input required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></label>
                <label className="text-xs font-medium text-slate-700">{t("Last name *")}<input required value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-2.5 text-sm" /></label>
                <RoleFields value={form} onChange={next => setForm({ ...form, ...next })} />
                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 sm:col-span-2">{form.email.trim()
                  ? 'L’utilisateur recevra par e-mail son nom d’utilisateur, puis un lien sécurisé pour activer son compte et choisir son mot de passe.'
                  : 'Sans e-mail : un mot de passe provisoire vous sera affiché pour le communiquer à la personne. Elle se connectera avec son identifiant ou son numéro de téléphone et choisira son mot de passe à la première connexion. Sans e-mail, elle ne pourra pas réinitialiser seule un mot de passe oublié.'}</p>
              </div>
              {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600">{t("Cancel")}</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"><Plus className="w-4 h-4" />{saving ? t("Creating…") : t("Create account")}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
