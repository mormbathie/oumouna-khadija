import { useEffect, useState } from 'react';
import { Download, ListOrdered, Printer } from 'lucide-react';
import { classesApi, classListsApi } from '../services/api';
import { escapeHtml, printSchoolDocument } from '../utils/schoolDocuments';

type Settings = { classId: string; sort: string; gender: string; regime: string; columns: string[] };
const STORAGE_KEY = 'class-lists-settings';
const input = 'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const sorts: [string, string][] = [['lastName', 'Nom'], ['firstName', 'Prénom'], ['matricule', 'Matricule'], ['dateOfBirth', 'Date de naissance']];

const loadSettings = (defaults: string[]): Settings => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && Array.isArray(saved.columns)) return { classId: '', sort: 'lastName', gender: '', regime: '', ...saved };
  } catch { /* the saved preference is optional */ }
  return { classId: '', sort: 'lastName', gender: '', regime: '', columns: defaults };
};

/** Class lists ("listes nominatives"): choose classes, columns, order and filters; view, print or export to Excel. */
export function ClassListsPage() {
  const [columns, setColumns] = useState<{ key: string; label: string }[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [lists, setLists] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([classListsApi.columns(), classesApi.getAll()])
      .then(([meta, classRows]) => {
        setColumns(meta.columns); setClasses(classRows);
        const initial = loadSettings(meta.defaults);
        setSettings({ ...initial, columns: initial.columns.filter(key => meta.columns.some(column => column.key === key)) });
      })
      .catch(e => setError(e.response?.data?.message || 'Chargement impossible.'));
  }, []);

  const params = (value: Settings) => ({ classId: value.classId || undefined, sort: value.sort, gender: value.gender || undefined, regime: value.regime || undefined, columns: value.columns.join(',') });
  useEffect(() => {
    if (!settings) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* optional */ }
    setLoading(true); setError('');
    classListsApi.lists(params(settings)).then(setLists).catch(e => setError(e.response?.data?.message || 'Chargement impossible.')).finally(() => setLoading(false));
  }, [settings?.classId, settings?.sort, settings?.gender, settings?.regime]);
  useEffect(() => { if (settings) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* optional */ } } }, [settings?.columns]);

  if (!settings) return <p className="p-8 text-center text-sm text-stone-500">{error || 'Chargement…'}</p>;
  const shown = columns.filter(column => settings.columns.includes(column.key));
  const toggleColumn = (key: string) => setSettings({ ...settings, columns: settings.columns.includes(key) ? settings.columns.filter(item => item !== key) : columns.map(c => c.key).filter(item => item === key || settings.columns.includes(item)) });
  const total = lists.reduce((sum, list) => sum + list.students.length, 0);

  const exportExcel = async () => {
    setExporting(true); setError('');
    try {
      const blob = await classListsApi.export(params(settings));
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      const className = settings.classId ? classes.find(c => c.id === settings.classId)?.name : 'toutes-les-classes';
      link.href = url; link.download = `liste-nominative-${String(className || 'classe').toLowerCase().replace(/[^a-z0-9]+/gi, '-')}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('Export Excel impossible.'); }
    finally { setExporting(false); }
  };

  const print = () => {
    const body = lists.map((list, index) => `<section style="${index < lists.length - 1 ? 'break-after:page;' : ''}">
      <h3>Liste nominative — ${escapeHtml(list.name)}</h3>
      <p class="muted">${list.students.length} élève(s) : ${list.boys} garçon(s), ${list.girls} fille(s)${list.teacher ? ` · Enseignant : ${escapeHtml(list.teacher)}` : ''}</p>
      <table><thead><tr>${shown.map(column => `<th>${escapeHtml(column.label)}</th>`).join('')}</tr></thead>
      <tbody>${list.students.map((student: any) => `<tr>${shown.map(column => `<td>${escapeHtml(student[column.key])}</td>`).join('')}</tr>`).join('')}</tbody></table>
    </section>`).join('');
    printSchoolDocument('Listes nominatives', body, lists[0]?.academicYear);
  };

  return <div className="mx-auto max-w-6xl space-y-5">
    <div>
      <h2 className="flex items-center gap-2 text-xl font-bold text-stone-900"><ListOrdered className="h-6 w-6 text-[#8a7330]"/>Listes nominatives</h2>
      <p className="mt-1 text-sm text-stone-500">Élèves actifs de l’année en cours, par classe. Choisissez les colonnes, l’ordre et les filtres, puis imprimez ou téléchargez en Excel (une feuille par classe).</p>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-medium text-stone-700">Classe<select value={settings.classId} onChange={e => setSettings({ ...settings, classId: e.target.value })} className={`${input} mt-1`}><option value="">Toutes les classes</option>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="text-sm font-medium text-stone-700">Trier par<select value={settings.sort} onChange={e => setSettings({ ...settings, sort: e.target.value })} className={`${input} mt-1`}>{sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="text-sm font-medium text-stone-700">Sexe<select value={settings.gender} onChange={e => setSettings({ ...settings, gender: e.target.value })} className={`${input} mt-1`}><option value="">Garçons et filles</option><option value="MALE">Garçons</option><option value="FEMALE">Filles</option></select></label>
        <label className="text-sm font-medium text-stone-700">Régime<select value={settings.regime} onChange={e => setSettings({ ...settings, regime: e.target.value })} className={`${input} mt-1`}><option value="">Internes et externes</option><option value="BOARDER">Internes</option><option value="DAY">Externes</option></select></label>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium text-stone-700">Colonnes</p>
        <div className="flex flex-wrap gap-2">{columns.map(column => { const on = settings.columns.includes(column.key); return <button key={column.key} type="button" onClick={() => toggleColumn(column.key)} aria-pressed={on}
          className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${on ? 'border-[#b3973f] bg-[#f4ecd2] text-stone-900' : 'border-stone-200 bg-white text-stone-500 hover:border-stone-300'}`}>{on ? '✓ ' : ''}{column.label}</button>; })}</div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
        <p className="text-sm text-stone-600">{loading ? 'Chargement…' : <><b>{lists.length}</b> classe(s) · <b>{total}</b> élève(s)</>}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={print} disabled={!lists.length || !shown.length} className={`${button} border border-stone-200 bg-white text-stone-700 hover:bg-stone-50`}><Printer className="h-4 w-4"/>Imprimer</button>
          <button type="button" onClick={() => void exportExcel()} disabled={exporting || !lists.length || !shown.length} className={`${button} bg-emerald-700 text-white hover:bg-emerald-800`}><Download className="h-4 w-4"/>{exporting ? 'Préparation…' : 'Télécharger Excel'}</button>
        </div>
      </div>
    </section>

    {!shown.length && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Choisissez au moins une colonne.</p>}
    {shown.length > 0 && lists.map(list => <section key={list.id} className="rounded-2xl border border-stone-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-stone-100 px-4 py-3">
        <h3 className="font-bold text-stone-900">{list.name}</h3>
        <p className="text-xs text-stone-500">{list.students.length} élève(s) · {list.boys} garçon(s) · {list.girls} fille(s){list.teacher ? ` · ${list.teacher}` : ''}</p>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="bg-stone-50 text-xs uppercase text-stone-500"><tr>{shown.map(column => <th key={column.key} className="whitespace-nowrap px-3 py-2">{column.label}</th>)}</tr></thead>
        <tbody className="divide-y divide-stone-100">{list.students.map((student: any) => <tr key={student.id} className="hover:bg-stone-50">{shown.map(column => <td key={column.key} className={`whitespace-nowrap px-3 py-2 ${column.key === 'lastName' ? 'font-semibold text-stone-900' : 'text-stone-700'} ${column.key === 'signature' ? 'w-40' : ''}`} dir={column.key === 'quranCircle' && student.quranCircle ? 'rtl' : undefined}>{student[column.key]}</td>)}</tr>)}</tbody>
      </table>{!list.students.length && <p className="p-4 text-center text-sm text-stone-400">Aucun élève.</p>}</div>
    </section>)}
  </div>;
}
