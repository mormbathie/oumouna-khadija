import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FileUp, Printer, RotateCcw, SkipForward, Upload, Users, Wallet, GraduationCap, UserCog } from 'lucide-react';
import { externalImportApi, type ImportCheck, type ImportFile, type ImportKindInfo, type ImportRun } from '../services/api';

const ICONS: Record<string, typeof Users> = { students: Users, payments: Wallet, grades: GraduationCap, staff: UserCog };
const errorText = (error: any, fallback: string) => {
  const message = error?.response?.data?.message;
  return Array.isArray(message) ? message.join(' ') : message || (error?.code === 'ECONNABORTED' ? 'Le serveur met trop de temps à répondre : importez le fichier en plusieurs parties.' : fallback);
};
const STATUS = {
  ok: { label: 'Prête', tone: 'bg-emerald-100 text-emerald-800' },
  done: { label: 'Importée', tone: 'bg-emerald-100 text-emerald-800' },
  skip: { label: 'Déjà présente', tone: 'bg-stone-100 text-stone-600' },
  error: { label: 'À corriger', tone: 'bg-rose-100 text-rose-800' },
} as const;
type Step = 'choose' | 'map' | 'check' | 'done';

/** Brings data kept elsewhere (Excel lists, another software) into the application, line by line and without duplicates. */
export function ExternalImport() {
  const [kinds, setKinds] = useState<ImportKindInfo[]>([]);
  const [kind, setKind] = useState('students');
  const [step, setStep] = useState<Step>('choose');
  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileName, setFileName] = useState('');
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [options, setOptions] = useState({ createInvoices: false, renewal: false });
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [only, setOnly] = useState<'all' | 'error' | 'ok' | 'skip'>('all');
  const [result, setResult] = useState<ImportRun | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { externalImportApi.kinds().then(setKinds).catch(e => setError(errorText(e, 'Chargement impossible.'))); }, []);

  const info = kinds.find(item => item.kind === kind);
  const rows = useMemo(() => !file ? [] : file.rows.map(row => Object.fromEntries(Object.entries(mapping).filter(([, column]) => column !== null && column !== undefined).map(([key, column]) => [key, row[column as number] ?? '']))), [file, mapping]);
  const body = () => ({ rows, firstLine: file?.firstLine ?? 2, options: kind === 'students' ? options : undefined });
  const missing = (info?.fields || []).filter(field => field.required && (mapping[field.key] === null || mapping[field.key] === undefined))
    // A name may come in one column ("Prénom Nom") instead of two.
    .filter(field => !(['firstName', 'lastName'].includes(field.key) && mapping.fullName != null))
    .filter(field => !(field.key === 'parentName' && mapping.parentFirstName != null));
  const needsStudent = (kind === 'payments' || kind === 'grades') && [mapping.matricule, mapping.studentName, mapping.lastName].every(column => column == null);

  const reset = () => { setStep('choose'); setFile(null); setFileName(''); setCheck(null); setResult(null); setError(''); };
  const pick = async (picked?: File) => {
    if (!picked) return;
    setBusy('read'); setError(''); setCheck(null); setResult(null);
    try {
      const read = await externalImportApi.read(picked);
      setFile(read); setFileName(picked.name); setMapping(read.suggestions[kind] || {}); setStep('map');
    } catch (e) { setError(errorText(e, 'Lecture du fichier impossible.')); }
    finally { setBusy(''); }
  };
  const verify = async () => {
    setBusy('check'); setError('');
    try { const checked = await externalImportApi.check(kind, body()); setCheck(checked); setOnly(checked.counts.error ? 'error' : 'all'); setStep('check'); }
    catch (e) { setError(errorText(e, 'Vérification impossible.')); }
    finally { setBusy(''); }
  };
  const run = async () => {
    if (!check?.counts.ok) return;
    if (!window.confirm(`Importer ${check.counts.ok} ligne(s) ? Les lignes à corriger et celles déjà présentes ne seront pas touchées.`)) return;
    setBusy('run'); setError('');
    try { setResult(await externalImportApi.run(kind, body())); setStep('done'); }
    catch (e) { setError(errorText(e, 'Import impossible.')); }
    finally { setBusy(''); }
  };
  const template = () => {
    if (!info) return;
    const line = info.fields.filter(field => field.key !== 'fullName' && field.key !== 'studentName' && field.key !== 'parentFirstName' && field.key !== 'parentLastName').map(field => `"${field.label.replace(/"/g, '""')}"`).join(';');
    save(new Blob(['﻿' + line + '\r\n'], { type: 'text/csv;charset=utf-8' }), `modele-import-${kind}.csv`);
  };
  const passwordsCsv = () => {
    if (!result?.extra.length) return;
    const lines = [['Nom', 'Identifiant', 'Téléphone', 'Mot de passe provisoire'], ...result.extra.map(item => [item.name, item.username, item.phone || '', item.password])];
    save(new Blob(['﻿' + lines.map(line => line.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'comptes-personnel.csv');
  };

  const shown = (check?.rows || []).filter(row => only === 'all' || row.status === only);
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" data-live-pause={step !== 'choose' ? '' : undefined}>
    <div className="border-b border-emerald-100 bg-emerald-50 p-5 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Importer depuis un autre fichier</p>
      <h3 className="mt-1 text-xl font-bold text-emerald-950">Reprendre des données tenues ailleurs</h3>
      <p className="mt-1 text-sm text-emerald-800">Listes Excel, ancien logiciel, cahier recopié… Chaque ligne est vérifiée avant l’import ; rien n’est importé deux fois.</p>
    </div>
    <div className="space-y-5 p-5 sm:p-6">
      <ol className="flex flex-wrap gap-2 text-xs font-semibold" aria-label="Étapes">
        {(['choose', 'map', 'check', 'done'] as Step[]).map((item, index) => <li key={item} className={`rounded-full px-3 py-1 ${step === item ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-500'}`}>{index + 1}. {['Fichier', 'Colonnes', 'Vérification', 'Résultat'][index]}</li>)}
      </ol>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

      {step === 'choose' && <div className="space-y-4">
        <fieldset disabled={Boolean(busy)}><legend className="mb-3 font-semibold text-slate-800">Que voulez-vous importer ?</legend>
          <div className="grid gap-3 sm:grid-cols-2">{kinds.map(item => { const Icon = ICONS[item.kind] || Users; return <label key={item.kind} className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${kind === item.kind ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600' : 'border-slate-200'}`}>
            <input type="radio" name="external-kind" value={item.kind} checked={kind === item.kind} onChange={() => setKind(item.kind)} className="mt-1" />
            <Icon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
            <span><strong className="block text-sm">{item.label}</strong><span className="mt-1 block text-xs leading-relaxed text-slate-600">{item.description}</span></span>
          </label>; })}</div>
        </fieldset>
        {info && <details className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
          <summary className="cursor-pointer font-semibold">Colonnes comprises pour « {info.label} »</summary>
          <ul className="mt-3 grid gap-1 sm:grid-cols-2">{info.fields.map(field => <li key={field.key}>{field.label}{field.required && <span className="text-rose-700"> *</span>}{field.hint && <span className="block text-xs text-slate-500">{field.hint}</span>}</li>)}</ul>
          <p className="mt-3 text-xs text-slate-500">Les titres de votre fichier n’ont pas besoin d’être identiques : vous choisirez la correspondance à l’étape suivante.</p>
          <button type="button" onClick={template} className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-emerald-800 hover:underline"><Download className="h-4 w-4" />Télécharger un modèle vide</button>
        </details>}
        <input id="external-import-file" type="file" accept=".xlsx,.csv" className="sr-only" disabled={Boolean(busy)} onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        <label htmlFor="external-import-file" className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white hover:bg-emerald-800 ${busy ? 'pointer-events-none opacity-50' : ''}`}><FileUp className="h-5 w-5" />{busy === 'read' ? 'Lecture du fichier…' : 'Choisir le fichier Excel ou CSV'}</label>
        <p className="text-xs text-slate-500">Excel (.xlsx) ou CSV, 3 000 lignes au plus. Un ancien fichier .xls doit être réenregistré en .xlsx. Seule la première feuille est lue.</p>
      </div>}

      {step === 'map' && file && info && <div className="space-y-4">
        <p className="text-sm text-slate-700"><strong>{fileName}</strong> : {file.rows.length} ligne(s), titres en ligne {file.firstLine - 1}. Pour chaque information, choisissez la colonne de votre fichier (les correspondances évidentes sont déjà faites).</p>
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {info.fields.map(field => { const column = mapping[field.key]; const sample = column != null ? file.rows.find(row => row[column])?.[column] : ''; return <div key={field.key} className="grid gap-2 p-3 sm:grid-cols-[1fr_1fr] sm:items-center">
            <div><p className="text-sm font-medium text-slate-800">{field.label}{field.required && <span className="text-rose-700"> *</span>}</p>{field.hint && <p className="text-xs text-slate-500">{field.hint}</p>}</div>
            <div>
              <select aria-label={field.label} value={column ?? ''} onChange={e => setMapping({ ...mapping, [field.key]: e.target.value === '' ? null : Number(e.target.value) })} className={`w-full rounded-lg border bg-white p-2.5 text-sm ${column != null ? 'border-emerald-400' : 'border-slate-300'}`}>
                <option value="">— Pas dans mon fichier —</option>
                {file.headers.map((header, index) => <option key={index} value={index}>{header}</option>)}
              </select>
              {sample ? <p className="mt-1 truncate text-xs text-slate-500">Ex. : {sample}</p> : null}
            </div>
          </div>; })}
        </div>
        {kind === 'students' && <div className="space-y-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          <label className="flex items-start gap-2"><input type="checkbox" checked={options.renewal} onChange={e => setOptions({ ...options, renewal: e.target.checked })} className="mt-1" /><span>Ce sont des élèves déjà inscrits les années précédentes (réinscription)</span></label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={options.createInvoices} onChange={e => setOptions({ ...options, createInvoices: e.target.checked })} className="mt-1" /><span>Créer leur facture d’inscription (laissez décoché si l’inscription a déjà été payée ailleurs : importez plutôt les paiements)</span></label>
        </div>}
        {kind === 'staff' && <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Aucun e-mail n’est envoyé : à la fin, vous obtenez la liste des identifiants et mots de passe provisoires à remettre à chacun (changement obligatoire à la première connexion).</p>}
        {(missing.length > 0 || needsStudent) && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">À choisir : {[...missing.map(field => field.label), ...(needsStudent ? ['le matricule ou le nom de l’élève'] : [])].join(', ')}.</p>}
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={reset} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-4 font-semibold text-slate-700"><ArrowLeft className="h-4 w-4" />Autre fichier</button>
          <button type="button" disabled={Boolean(busy) || missing.length > 0 || needsStudent} onClick={verify} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50"><CheckCircle2 className="h-5 w-5" />{busy === 'check' ? 'Vérification…' : 'Vérifier les lignes'}</button>
        </div>
      </div>}

      {step === 'check' && check && <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([['all', 'Lignes', check.counts.total, 'text-slate-900'], ['ok', 'Prêtes', check.counts.ok, 'text-emerald-700'], ['skip', 'Déjà présentes', check.counts.skip, 'text-stone-600'], ['error', 'À corriger', check.counts.error, 'text-rose-700']] as const).map(([key, label, value, tone]) =>
            <button key={key} type="button" aria-pressed={only === key} onClick={() => setOnly(key)} className={`rounded-xl border p-3 text-left ${only === key ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-slate-200'}`}><span className={`block text-2xl font-black ${tone}`}>{value}</span><span className="text-xs text-slate-600">{label}</span></button>)}
        </div>
        {check.counts.error > 0 && <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-5 w-5 shrink-0" />Les lignes à corriger seront laissées de côté. Vous pouvez les corriger dans votre fichier puis le réimporter : les lignes déjà importées seront reconnues et ignorées.</p>}
        <div className="max-h-[28rem] overflow-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-2.5">Ligne</th><th className="p-2.5">Contenu</th><th className="p-2.5">État</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{shown.slice(0, 500).map(row => <tr key={row.line} className="align-top">
              <td className="p-2.5 font-mono text-xs text-slate-500">{row.line}</td>
              <td className="p-2.5"><span className="font-medium text-slate-800">{row.summary || '—'}</span>{row.messages.length > 0 && <span className={`mt-0.5 block text-xs ${row.status === 'error' ? 'text-rose-700' : 'text-slate-500'}`}>{row.messages.join(' ')}</span>}</td>
              <td className="p-2.5"><span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS[row.status].tone}`}>{STATUS[row.status].label}</span></td>
            </tr>)}</tbody>
          </table>
          {shown.length > 500 && <p className="p-3 text-center text-xs text-slate-500">500 premières lignes affichées sur {shown.length}.</p>}
          {!shown.length && <p className="p-6 text-center text-sm text-slate-500">Aucune ligne.</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" disabled={Boolean(busy)} onClick={() => setStep('map')} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-4 font-semibold text-slate-700"><ArrowLeft className="h-4 w-4" />Modifier les colonnes</button>
          <button type="button" disabled={Boolean(busy) || !check.counts.ok} onClick={run} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50"><Upload className="h-5 w-5" />{busy === 'run' ? 'Import en cours… (ne fermez pas la page)' : `Importer ${check.counts.ok} ligne(s)`}</button>
        </div>
      </div>}

      {step === 'done' && result && <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-emerald-50 p-3"><CheckCircle2 className="h-5 w-5 text-emerald-700" /><span className="mt-1 block text-2xl font-black text-emerald-800">{result.done}</span><span className="text-xs text-emerald-900">importée(s)</span></div>
          <div className="rounded-xl bg-stone-100 p-3"><SkipForward className="h-5 w-5 text-stone-600" /><span className="mt-1 block text-2xl font-black text-stone-700">{result.skipped}</span><span className="text-xs text-stone-700">déjà présente(s)</span></div>
          <div className="rounded-xl bg-rose-50 p-3"><AlertTriangle className="h-5 w-5 text-rose-700" /><span className="mt-1 block text-2xl font-black text-rose-800">{result.failed}</span><span className="text-xs text-rose-900">non importée(s)</span></div>
        </div>
        {result.extra.length > 0 && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 print:border-0">
          <h4 className="font-bold text-amber-950">Identifiants à remettre au personnel</h4>
          <p className="mt-1 text-sm text-amber-900">Notez ou imprimez cette liste maintenant : les mots de passe ne seront plus affichés. Chacun devra changer le sien à la première connexion.</p>
          <table className="mt-3 w-full text-left text-sm"><thead className="text-xs uppercase text-amber-800"><tr><th className="py-1.5">Nom</th><th>Identifiant</th><th>Téléphone</th><th>Mot de passe provisoire</th></tr></thead>
            <tbody>{result.extra.map(item => <tr key={item.username} className="border-t border-amber-200"><td className="py-1.5">{item.name}</td><td className="font-mono">{item.username}</td><td>{item.phone || '—'}</td><td className="font-mono font-bold">{item.password}</td></tr>)}</tbody></table>
          <div className="mt-3 flex flex-wrap gap-3 print:hidden">
            <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg border border-amber-400 bg-white px-3 py-2 text-sm font-semibold text-amber-900"><Printer className="h-4 w-4" />Imprimer</button>
            <button type="button" onClick={passwordsCsv} className="inline-flex items-center gap-2 rounded-lg border border-amber-400 bg-white px-3 py-2 text-sm font-semibold text-amber-900"><Download className="h-4 w-4" />Télécharger (CSV)</button>
          </div>
        </div>}
        {result.results.some(row => row.status === 'error') && <div className="rounded-xl border border-rose-200 p-3">
          <h4 className="text-sm font-bold text-rose-800">Lignes non importées</h4>
          <ul className="mt-2 max-h-64 space-y-1 overflow-auto text-sm">{result.results.filter(row => row.status === 'error').map(row => <li key={row.line}><span className="font-mono text-xs text-slate-500">Ligne {row.line} : </span>{row.message}</li>)}</ul>
        </div>}
        <button type="button" onClick={reset} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white"><RotateCcw className="h-4 w-4" />Importer un autre fichier</button>
      </div>}
    </div>
  </section>;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
