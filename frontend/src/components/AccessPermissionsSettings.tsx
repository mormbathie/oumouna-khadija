import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { permissionsApi, type AccessPermission } from '../services/api';

const roleLabels: Record<string, string> = { DIRECTEUR: 'Directeur', COMPTABLE: 'Comptable' };

/** Administrator: choose which roles hold each adjustable right. The administrator always keeps every right. */
export function AccessPermissionsSettings() {
  const [roles, setRoles] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<AccessPermission[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const apply = (data: { roles: string[]; permissions: AccessPermission[] }) => { setRoles(data.roles); setPermissions(data.permissions); };
  useEffect(() => { permissionsApi.list().then(apply).catch(e => setError(e.response?.data?.message || 'Chargement impossible.')); }, []);

  const toggle = async (permission: AccessPermission, role: string) => {
    const granted = !permission.roles.includes(role);
    const next = granted ? [...permission.roles, role] : permission.roles.filter(item => item !== role);
    setBusy(`${permission.key}:${role}`); setError(''); setNotice('');
    try {
      apply(await permissionsApi.set(permission.key, next));
      setNotice(`${roleLabels[role] || role} : « ${permission.label} » ${granted ? 'accordé' : 'retiré'}.`);
    } catch (e: any) { setError(e.response?.data?.message || 'Modification impossible.'); }
    finally { setBusy(''); }
  };

  const categories = [...new Set(permissions.map(permission => permission.category))];
  return <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
    <h3 className="flex items-center gap-2 text-lg font-bold text-stone-900"><KeyRound className="h-5 w-5 text-amber-600"/>Droits d’accès</h3>
    <p className="mt-1 text-sm text-stone-500">Cochez ce que chaque rôle peut faire. L’administrateur garde toujours tous les droits. Chaque changement est inscrit au journal et s’applique immédiatement.</p>
    {error && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {categories.map(category => <div key={category} className="mt-4 overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-xs uppercase tracking-wider text-stone-500">
          <th className="py-2 text-start font-bold">{category}</th>
          {roles.map(role => <th key={role} className="w-24 py-2 text-center font-bold">{roleLabels[role] || role}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-stone-100">{permissions.filter(permission => permission.category === category).map(permission => <tr key={permission.key}>
          <td className="py-3 pe-3"><p className="font-semibold text-stone-900">{permission.label}</p><p className="text-xs text-stone-500">{permission.description}</p></td>
          {roles.map(role => <td key={role} className="text-center">
            <input type="checkbox" aria-label={`${roleLabels[role] || role} : ${permission.label}`} className="h-5 w-5 accent-amber-600" checked={permission.roles.includes(role)} disabled={busy === `${permission.key}:${role}`} onChange={() => void toggle(permission, role)}/>
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>)}
  </section>;
}
