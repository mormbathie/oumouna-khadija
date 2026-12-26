import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Users, X } from 'lucide-react';
import { t } from '../i18n/index';
import { arabicGroupsApi, classesApi } from '../services/api';

type Group = { id?: string; key: string; name: string; gender: string | null; teacherId: string | null; count?: number };
type Overview = {
  classroom: { id: string; name: string };
  teachers: { id: string; name: string }[];
  groups: { id: string; name: string; gender: string | null; teacherId: string | null; teacherName: string | null; count: number }[];
  pupils: { enrollmentId: string; studentId: string; firstName: string; lastName: string; matricule: string; gender: string; groupId: string | null }[];
};

const errorText = (error: any, fallback: string) => { const message = error?.response?.data?.message; return (Array.isArray(message) ? message.join(', ') : message) || t(fallback); };
let counter = 0;
const keyed = (data: Overview): Group[] => data.groups.map(group => ({ ...group, key: group.id }));

/**
 * A class shared by several teachers: groups (girls / boys…), each with its teacher. A teacher leading a group
 * sees only that group's pupils; fees, invoices and statistics stay those of the class.
 */
export const ClassGroupsModal: React.FC<{ classroomId: string; arabic?: boolean; onClose: () => void; onSaved?: () => void }> = ({ classroomId, arabic = false, onClose, onSaved }) => {
  const groupsApi = arabic ? arabicGroupsApi : classesApi;
  const [data, setData] = useState<Overview | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');

  const show = (next: Overview) => { setData(next); setGroups(keyed(next)); };
  useEffect(() => { groupsApi.groups(classroomId).then(show).catch(e => setError(errorText(e, 'Chargement impossible.'))); }, [classroomId, arabic]);

  const dirty = useMemo(() => JSON.stringify(groups.map(({ id, name, gender, teacherId }) => ({ id, name, gender, teacherId }))) !== JSON.stringify((data?.groups || []).map(({ id, name, gender, teacherId }) => ({ id, name, gender, teacherId }))), [groups, data]);
  const run = async (action: () => Promise<Overview>, done: string) => {
    setBusy(true); setError(''); setNotice('');
    try { show(await action()); setNotice(t(done)); onSaved?.(); }
    catch (e) { setError(errorText(e, 'Action impossible.')); }
    finally { setBusy(false); }
  };
  const save = () => run(() => groupsApi.saveGroups(classroomId, groups.map(({ id, name, gender, teacherId }) => ({ id, name, gender, teacherId }))), 'Groupes enregistrés.');
  const split = () => {
    if (dirty && !window.confirm(t('Les modifications non enregistrées seront perdues. Continuer ?'))) return;
    void run(() => groupsApi.splitGroupsByGender(classroomId), 'Élèves répartis : les filles d’un côté, les garçons de l’autre.');
  };
  const move = (enrollmentId: string, groupId: string) => run(() => groupsApi.assignGroup(classroomId, [enrollmentId], groupId || null), 'Élève déplacé.');
  const update = (key: string, patch: Partial<Group>) => setGroups(list => list.map(group => group.key === key ? { ...group, ...patch } : group));

  const pupils = (data?.pupils || []).filter(pupil => !search || `${pupil.firstName} ${pupil.lastName} ${pupil.matricule}`.toLowerCase().includes(search.toLowerCase()));
  const saved = data?.groups || [];
  const unplaced = (data?.pupils || []).filter(pupil => !pupil.groupId).length;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 backdrop-blur-xs sm:p-4">
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col rounded-2xl bg-white text-sm shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-800"><Users className="h-5 w-5 text-emerald-700" />{t('Groupes de {0}', [data?.classroom.name || '…'])}</h3>
            <p className="mt-1 text-xs text-slate-500">{arabic ? t('Chaque enseignant d’un groupe ne voit que les élèves de son groupe : liste, appel, notes et bulletins d’arabe (classés dans le groupe). Tout enseignant ou oustaz peut mener un groupe.') : t('Chaque enseignant d’un groupe ne voit que les élèves de son groupe : liste, appel, notes, bulletins (classés dans le groupe) et listes. Frais et factures restent ceux de la classe.')}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('Fermer')} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="overflow-y-auto p-5">
          {error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p>}
          {notice && <p role="status" className="mb-3 rounded-lg bg-emerald-50 p-3 text-emerald-800">{notice}</p>}
          {!data && !error && <p className="py-8 text-center text-slate-400">{t('Chargement…')}</p>}
          {data && <>
            {!arabic && data.teachers.length < 2 && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">{t('Ajoutez d’abord le deuxième enseignant à la classe (« Autres professeurs de la classe ») pour pouvoir le choisir pour un groupe.')}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold text-slate-800">{t('Groupes et enseignants')}</h4>
              <button type="button" disabled={busy || !data.pupils.length} onClick={split} className="rounded-lg border border-emerald-600 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50">{t('Répartir filles / garçons')}</button>
            </div>
            <div className="mt-3 space-y-2">
              {groups.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">{t('Aucun groupe : tous les enseignants de la classe voient toute la classe.')}</p>}
              {groups.map(group => (
                <div key={group.key} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[1fr_8rem_1fr_auto] sm:items-end">
                  <label className="text-xs font-medium text-slate-600">{t('Nom du groupe')}<input value={group.name} maxLength={60} onChange={e => update(group.key, { name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm" /></label>
                  <label className="text-xs font-medium text-slate-600">{t('Nouveaux élèves')}<select value={group.gender || ''} onChange={e => update(group.key, { gender: e.target.value || null })} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm"><option value="">{t('À la main')}</option><option value="FEMALE">{t('Filles')}</option><option value="MALE">{t('Garçons')}</option></select></label>
                  <label className="text-xs font-medium text-slate-600">{t('Enseignant du groupe')}<select value={group.teacherId || ''} onChange={e => update(group.key, { teacherId: e.target.value || null })} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm"><option value="">{t('Aucun')}</option>{data.teachers.map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></label>
                  <div className="flex items-center justify-between gap-2 sm:justify-end">
                    {group.id && <span className="text-xs text-slate-500">{t('{0} élève(s)', [saved.find(row => row.id === group.id)?.count ?? 0])}</span>}
                    <button type="button" onClick={() => setGroups(list => list.filter(row => row.key !== group.key))} aria-label={t('Supprimer le groupe {0}', [group.name])} className="rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => setGroups(list => [...list, { key: `new-${++counter}`, name: '', gender: null, teacherId: null }])} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Plus className="h-4 w-4" />{t('Ajouter un groupe')}</button>
              <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{t(busy ? 'Enregistrement…' : 'Enregistrer les groupes')}</button>
            </div>

            {saved.length > 0 && <section className="mt-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-semibold text-slate-800">{t('Élèves ({0})', [data.pupils.length])}{unplaced > 0 && <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{t('{0} sans groupe', [unplaced])}</span>}</h4>
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Rechercher un élève…')} className="w-full rounded-lg border border-slate-200 p-2 sm:w-56" />
              </div>
              {dirty && <p className="mt-2 text-xs text-amber-700">{t('Enregistrez d’abord les groupes pour y placer les élèves.')}</p>}
              <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                {pupils.map(pupil => (
                  <li key={pupil.enrollmentId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span className="min-w-0"><span className="font-medium text-slate-800">{pupil.lastName} {pupil.firstName}</span> <span className="text-xs text-slate-500">· {pupil.gender === 'FEMALE' ? t('Fille') : t('Garçon')} · {pupil.matricule}</span></span>
                    <select disabled={busy || dirty} value={pupil.groupId || ''} onChange={e => void move(pupil.enrollmentId, e.target.value)} aria-label={t('Groupe de {0}', [`${pupil.firstName} ${pupil.lastName}`])} className="rounded-lg border border-slate-200 bg-white p-1.5 text-xs">
                      <option value="">{t('Sans groupe')}</option>
                      {saved.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </section>}
          </>}
        </div>
      </div>
    </div>
  );
};
