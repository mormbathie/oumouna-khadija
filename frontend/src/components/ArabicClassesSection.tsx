import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Languages, Pencil, Plus, Users, X } from 'lucide-react';
import api from '../services/api';
import { t } from '../i18n/index';
import { ClassGroupsModal } from './ClassGroupsModal';

type Props = { levels: string[] };
const errorOf = (err: any) => err.response?.data?.message || err.message || t('An error occurred.');

/**
 * Arabic classes (CI arabe, CP arabe…) on the classes page: own teacher and pupils, independent of the French
 * class and never billed. A pupil may be CP in French and CI in Arabic. Roll call, marks and report cards are
 * on the « Classes d’arabe » page.
 */
export const ArabicClassesSection: React.FC<Props> = ({ levels }) => {
  const [rooms, setRooms] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([]);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState({ name: '', level: 'CI', teacherId: '' });
  const [membersOf, setMembersOf] = useState<any | null>(null);
  const [pupils, setPupils] = useState<any[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [groupsOf, setGroupsOf] = useState<string | null>(null);

  const load = () => api.get('/arabic-classes').then(r => setRooms(r.data)).catch(() => setRooms([]));
  useEffect(() => {
    void load();
    api.get('/arabic-classes/teachers').then(r => setTeachers(r.data)).catch(() => setTeachers([]));
  }, []);

  const openForm = (room?: any) => {
    setEditing(room || {});
    setForm({ name: room?.name || '', level: room?.level || levels[0] || 'CI', teacherId: room?.teacherId || '' });
  };

  const saveForm = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = { name: form.name, level: form.level, teacherId: form.teacherId || null };
      if (editing?.id) await api.put(`/arabic-classes/${editing.id}`, payload);
      else await api.post('/arabic-classes', payload);
      setEditing(null);
      await load();
    } catch (err) { alert(errorOf(err)); } finally { setSaving(false); }
  };

  const openMembers = async (room: any) => {
    try {
      const list = (await api.get('/arabic-classes/pupils')).data;
      setPupils(list);
      setChosen(new Set(list.filter((p: any) => p.arabicClassId === room.id).map((p: any) => p.id)));
      setSearch('');
      setMembersOf(room);
    } catch (err) { alert(errorOf(err)); }
  };

  const toggle = (id: string) => setChosen(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const addLevel = () => setChosen(prev => new Set([...prev, ...pupils.filter(p => p.frenchLevel === membersOf?.level && !p.arabicClassId).map(p => p.id)]));

  const saveMembers = async () => {
    setSaving(true);
    try {
      await api.put(`/arabic-classes/${membersOf.id}/students`, { studentIds: [...chosen] });
      setMembersOf(null);
      await load();
    } catch (err) { alert(errorOf(err)); } finally { setSaving(false); }
  };

  // Pupils grouped by French class, filtered by the search.
  const groups = useMemo(() => {
    const words = search.trim().toLowerCase();
    const shown = pupils.filter(p => !words || `${p.firstName} ${p.lastName} ${p.matricule} ${p.frenchClass}`.toLowerCase().includes(words));
    const byClass = new Map<string, any[]>();
    for (const p of shown) byClass.set(p.frenchClass, [...(byClass.get(p.frenchClass) || []), p]);
    return [...byClass.entries()];
  }, [pupils, search]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
      <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-sm text-slate-800 flex items-center gap-1.5"><Languages className="h-4 w-4 text-emerald-700" />{t('Classes d’arabe')}</h3>
          <p className="text-[11px] text-slate-500">{t('Indépendantes de la classe de français et jamais facturées : un élève peut être en CP en français et en CI en arabe.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/arabic-classes" className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"><ExternalLink className="h-3.5 w-3.5" />{t('Appel, notes et bulletins')}</Link>
          <button type="button" onClick={() => openForm()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700">
            <Plus className="h-3.5 w-3.5" />{t('Ajouter une classe d’arabe')}
          </button>
        </div>
      </div>
      {rooms.length === 0 ? (
        <p className="p-6 text-center text-xs text-slate-400">{t('Aucune classe d’arabe pour cette année.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100/60 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3">{t('Classe')}</th>
                <th className="px-4 py-3">{t('Niveau')}</th>
                <th className="px-4 py-3">{t('Enseignant')}</th>
                <th className="px-4 py-3 text-center">{t('Élèves')}</th>
                <th className="px-5 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rooms.map(room => (
                <tr key={room.id} className="hover:bg-slate-50">
                  <td className="px-5 py-3 font-semibold text-slate-800">{room.name}{room.groups?.length > 0 && <span className="mt-1 flex flex-wrap gap-1">{room.groups.map((group: any) => <span key={group.id} className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-800">{group.name}{group.teacherName ? ` · ${group.teacherName}` : ''} ({group.pupils ?? 0})</span>)}</span>}</td>
                  <td className="px-4 py-3 text-slate-600">{room.level}</td>
                  <td className="px-4 py-3 text-slate-700">{room.teacherName || <span className="text-amber-700">{t('No teacher')}</span>}</td>
                  <td className="px-4 py-3 text-center font-bold text-slate-700">{room.pupils ?? 0}</td>
                  <td className="px-5 py-3 text-right space-x-2 whitespace-nowrap">
                    <button type="button" onClick={() => void openMembers(room)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-emerald-800 hover:bg-emerald-50"><Users className="h-3 w-3" />{t('Élèves')}</button>
                    <button type="button" onClick={() => setGroupsOf(room.id)} className="inline-flex items-center gap-1 rounded-lg border border-violet-200 px-2 py-1 text-violet-800 hover:bg-violet-50"><Users className="h-3 w-3" />{t('Groupes')}{room.groups?.length ? ` (${room.groups.length})` : ''}</button>
                    <button type="button" onClick={() => openForm(room)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-emerald-800 hover:bg-emerald-50"><Pencil className="h-3 w-3" />{t('Modifier')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form onSubmit={saveForm} className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-800">{editing.id ? t('Modifier la classe d’arabe') : t('Ajouter une classe d’arabe')}</h3>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:bg-slate-100 p-1 rounded-lg"><X className="w-5 h-5" /></button>
            </div>
            <label className="block font-medium text-slate-700">{t('Nom *')}
              <input required value={form.name} placeholder={t('Ex : CI arabe')} onChange={e => setForm({ ...form, name: e.target.value })} className="mt-1 w-full p-2.5 border border-slate-200 rounded-lg" />
            </label>
            <label className="block font-medium text-slate-700">{t('Niveau *')}
              <select value={form.level} onChange={e => setForm({ ...form, level: e.target.value })} className="mt-1 w-full p-2.5 border border-slate-200 rounded-lg bg-white">
                {[...new Set([...levels, form.level].filter(Boolean))].map(level => <option key={level} value={level}>{level}</option>)}
              </select>
            </label>
            <label className="block font-medium text-slate-700">{t('Enseignant')}
              <select value={form.teacherId} onChange={e => setForm({ ...form, teacherId: e.target.value })} className="mt-1 w-full p-2.5 border border-slate-200 rounded-lg bg-white">
                <option value="">{t('No teacher')}</option>
                {teachers.map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}
              </select>
            </label>
            <div className="flex justify-end gap-3 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg">{t('Annuler')}</button>
              <button disabled={saving} className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-medium disabled:opacity-50">{editing.id ? t('Enregistrer') : t('Ajouter')}</button>
            </div>
          </form>
        </div>
      )}

      {membersOf && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col text-xs">
            <div className="p-5 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-base text-slate-800">{t('Élèves de')} {membersOf.name}</h3>
                <p className="text-slate-500">{chosen.size} {t('élève(s) choisi(s). Un élève déjà dans une autre classe d’arabe y sera retiré.')}</p>
              </div>
              <button type="button" onClick={() => setMembersOf(null)} className="text-slate-400 hover:bg-slate-100 p-1 rounded-lg"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-4 flex flex-wrap gap-2 border-b border-slate-100">
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Rechercher un élève ou une classe…')} className="flex-1 min-w-48 p-2 border border-slate-200 rounded-lg" />
              <button type="button" onClick={addLevel} className="rounded-lg border border-emerald-600 px-3 py-2 font-semibold text-emerald-800 hover:bg-emerald-50">{t('Cocher les élèves du même niveau en français')} ({membersOf.level})</button>
            </div>
            <div className="overflow-y-auto p-4 space-y-4">
              {groups.length === 0 && <p className="text-center text-slate-400">{t('Aucun élève inscrit cette année.')}</p>}
              {groups.map(([frenchClass, list]) => (
                <div key={frenchClass}>
                  <p className="mb-1 font-bold text-slate-700">{frenchClass} ({t('français')})</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {list.map((p: any) => (
                      <label key={p.id} className="flex min-h-9 items-center gap-2 rounded-lg px-2 hover:bg-slate-50">
                        <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} />
                        <span className="font-medium text-slate-800">{p.firstName} {p.lastName}</span>
                        {p.arabicClass && p.arabicClassId !== membersOf.id && <span className="ml-auto rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800">{p.arabicClass}</span>}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-3">
              <button type="button" onClick={() => setMembersOf(null)} className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg">{t('Annuler')}</button>
              <button type="button" disabled={saving} onClick={() => void saveMembers()} className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-medium disabled:opacity-50">{t('Enregistrer')}</button>
            </div>
          </div>
        </div>
      )}
      {groupsOf && <ClassGroupsModal arabic classroomId={groupsOf} onClose={() => setGroupsOf(null)} onSaved={() => void load()} />}
    </div>
  );
};
