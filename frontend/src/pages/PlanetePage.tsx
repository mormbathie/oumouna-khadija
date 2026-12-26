import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { t } from '../i18n';

const messageFrom = async (error: any) => {
  const data = error.response?.data;
  if (data instanceof Blob) { try { return JSON.parse(await data.text()).message; } catch { /* not JSON */ } }
  return data?.message || error.message || t('An error occurred.');
};
const save = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const nameFrom = (headers: any, fallback: string) => /filename="([^"]+)"/.exec(headers?.['content-disposition'] || '')?.[1] || fallback;

/**
 * Export of the pupils to PLANETE 3, the Ministry's platform: one Excel file per class, written in the
 * « Template XLS » PLANETE gives (Élèves > Template XLS). Pupils who already have an IEN are left out.
 */
export function PlanetePage() {
  const [data, setData] = useState<any>(null);
  const [school, setSchool] = useState({ code: '', name: '' });
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const preview = (await api.get('/planete/preview')).data;
      setData(preview); setSchool(preview.school);
      setSelected(preview.classes.filter((c: any) => c.planeteLevel && c.toExport).map((c: any) => c.id));
    } catch (err) { setError(await messageFrom(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (err) { setError(await messageFrom(err)); } finally { setBusy(false); }
  };
  const saveSchool = () => run(async () => { await api.patch('/planete/school', school); setMessage(t('École enregistrée.')); await load(); });
  const upload = (file?: File) => file && run(async () => {
    const form = new FormData(); form.append('file', file);
    await api.post('/planete/template', form); setMessage(t('Modèle PLANETE enregistré : les exports l’utiliseront.')); await load();
  });
  const removeTemplate = () => window.confirm(t('Retirer le modèle déposé ? L’export reprendra le modèle du guide.')) && run(async () => { await api.delete('/planete/template'); await load(); });
  const downloadTemplate = () => run(async () => { const r = await api.get('/planete/template', { responseType: 'blob' }); save(r.data, nameFrom(r.headers, 'modele_PLANETE.xlsx')); });
  const exportFiles = () => run(async () => {
    const r = await api.post('/planete/export', { classIds: selected }, { responseType: 'blob' });
    save(r.data, nameFrom(r.headers, 'PLANETE.zip')); setMessage(t('Fichiers prêts : importez-les classe par classe dans PLANETE (Élèves > Import élèves).'));
  });

  if (!data) return <div className="mx-auto max-w-5xl">{error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : t('Chargement…')}</div>;
  const exportable = data.classes.filter((c: any) => c.planeteLevel);
  const excluded = data.classes.filter((c: any) => !c.planeteLevel);
  const missing = exportable.flatMap((c: any) => c.missing.map((m: any) => ({ ...m, classe: c.name })));
  const total = exportable.filter((c: any) => selected.includes(c.id)).reduce((sum: number, c: any) => sum + c.toExport, 0);

  return <div className="mx-auto max-w-5xl space-y-5">
    <div><h2 className="text-2xl font-bold">{t('Export vers PLANETE 3')}</h2>
      <p className="text-sm text-slate-600">{t('Prépare le fichier d’import des élèves de PLANETE 3 (premier enrôlement), une classe par fichier. Dans PLANETE : Élèves > Import élèves, choisissez le niveau et la classe, puis le fichier correspondant. Les élèves qui ont déjà un IEN ne sont pas repris.')}</p></div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

    <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
      <h3 className="font-bold">{t('1. L’école dans PLANETE')}</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
        <label className="text-sm">{t('Code école')}<input value={school.code} onChange={e => setSchool({ ...school, code: e.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
        <label className="text-sm">{t('Nom école')}<input value={school.name} onChange={e => setSchool({ ...school, name: e.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
        <button disabled={busy} onClick={() => void saveSchool()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">{t('Enregistrer')}</button>
      </div>
    </section>

    <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
      <h3 className="font-bold">{t('2. Le modèle PLANETE')}</h3>
      {data.template
        ? <p className="mt-2 text-sm">{t('Modèle déposé')} : <b>{data.template.name}</b> · {new Date(data.template.uploadedAt).toLocaleDateString()}{data.template.uploadedBy ? ` · ${data.template.uploadedBy}` : ''}</p>
        : <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('Aucun modèle déposé : l’export utilise une copie du modèle montré dans le guide PLANETE. Pour être sûr que PLANETE accepte le fichier, téléchargez le « Template XLS » depuis PLANETE (Élèves > Template XLS) et déposez-le ici.')}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <label className="cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold">{t(data.template ? 'Remplacer le modèle' : 'Déposer le modèle (.xlsx)')}<input type="file" accept=".xlsx" className="hidden" disabled={busy} onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
        <button disabled={busy} onClick={() => void downloadTemplate()} className="rounded-lg border px-3 py-2 text-sm">{t('Voir le modèle utilisé')}</button>
        {data.template && <button disabled={busy} onClick={() => void removeTemplate()} className="rounded-lg border px-3 py-2 text-sm text-rose-700">{t('Retirer')}</button>}
      </div>
    </section>

    <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
      <h3 className="font-bold">{t('3. Les classes à exporter')}</h3>
      <div className="mt-3 overflow-x-auto"><table className="min-w-full text-left text-sm">
        <thead><tr className="border-b text-slate-500"><th className="p-2"></th><th className="p-2">{t('Classe')}</th><th className="p-2">{t('Niveau PLANETE')}</th><th className="p-2">{t('À exporter')}</th><th className="p-2">{t('Déjà avec IEN')}</th><th className="p-2">{t('Redoublants')}</th><th className="p-2">{t('Sans extrait')}</th><th className="p-2">{t('À compléter')}</th></tr></thead>
        <tbody>{exportable.map((c: any) => <tr key={c.id} className="border-b">
          <td className="p-2"><input type="checkbox" disabled={!c.toExport} checked={selected.includes(c.id)} onChange={() => setSelected(s => s.includes(c.id) ? s.filter(id => id !== c.id) : [...s, c.id])} aria-label={c.name} /></td>
          <td className="p-2 font-medium">{c.name}</td><td className="p-2">{c.planeteLevel}</td><td className="p-2">{c.toExport}</td><td className="p-2">{c.alreadyEnrolled || '—'}</td>
          <td className="p-2">{c.repeating || '—'}</td><td className="p-2">{c.withoutCertificate || '—'}</td><td className={`p-2 ${c.missing.length ? 'text-amber-700' : 'text-slate-400'}`}>{c.missing.length || '—'}</td>
        </tr>)}</tbody>
      </table></div>
      {excluded.length > 0 && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{t('Non exportées (PLANETE n’a pas ce niveau)')} : {excluded.map((c: any) => `${c.name} (${c.pupils})`).join(', ')}</p>}
      {missing.length > 0 && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        <p className="font-semibold">{t('Lieu de naissance manquant ({0}) — à compléter dans la fiche de l’élève avant l’export :', [missing.length])}</p>
        <ul className="mt-1 list-disc pl-5">{missing.slice(0, 50).map((m: any) => <li key={m.id}>{m.name} · {m.classe} · {m.matricule}</li>)}</ul>
        {missing.length > 50 && <p>…</p>}
        <Link to="/students" className="mt-2 inline-block font-semibold text-amber-900 underline">{t('Ouvrir les élèves')}</Link>
      </div>}
      <p className="mt-3 text-xs text-slate-500">{t('Le redoublement et l’existence de l’extrait de naissance se règlent dans la fiche de chaque élève (par défaut : passant, extrait « Oui »). Quand PLANETE a attribué les IEN, saisissez-les dans les fiches : ces élèves ne seront plus exportés.')}</p>
      <button disabled={busy || !total} onClick={() => void exportFiles()} className="mt-4 rounded-lg bg-emerald-700 px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? t('Préparation…') : t('Télécharger les fichiers PLANETE ({0} élèves)', [total])}</button>
    </section>
  </div>;
}
