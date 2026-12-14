import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Ban, Download, Printer, Search, X } from 'lucide-react';
import { certificatesApi, permissionsApi, type CertificateContent, type CertificateRecord, type CertificateStudent } from '../services/api';
import { certificateHtml, downloadCertificate, printCertificate } from '../utils/certificatePrint';

const today = () => new Date().toISOString().slice(0, 10);
const shortDate = (value: string) => new Date(value).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
const message = (e: any, fallback: string) => e?.response?.data?.message || e?.message || fallback;
const PURPOSES = ['Dossier administratif', 'Demande de bourse', 'Dossier d’allocations familiales', 'Inscription dans un autre établissement', 'Demande de passeport ou de visa'];

/** Certificats de scolarité: pick a pupil, the certificate fills itself from the record; numbered, stamped, verifiable. */
export function CertificatesPage() {
  const [rights, setRights] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<CertificateStudent[]>([]);
  const [searching, setSearching] = useState(false);
  const [student, setStudent] = useState<CertificateStudent | null>(null);
  const [form, setForm] = useState({ academicYearId: '', purpose: '', note: '', place: 'Dakar', issuedOn: today() });
  const [preview, setPreview] = useState<(CertificateContent & { signerName: string; signerTitle: string }) | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState<CertificateRecord[]>([]);
  const [more, setMore] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [cancelling, setCancelling] = useState<CertificateRecord | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    permissionsApi.mine().then(setRights).catch(() => {});
  }, []);

  // Pupil search, as the name or matricule is typed.
  useEffect(() => {
    const term = search.trim();
    if (term.length < 2) { setResults([]); return; }
    let live = true;
    setSearching(true);
    const timer = setTimeout(() => certificatesApi.students(term).then(rows => { if (live) setResults(rows); }).catch(e => { if (live) setError(message(e, 'Recherche impossible.')); }).finally(() => { if (live) setSearching(false); }), 300);
    return () => { live = false; clearTimeout(timer); };
  }, [search]);

  const input = useMemo(() => student ? { studentId: student.id, ...form } : null, [student, form]);

  // Live preview, computed by the server with the same wording as the certificate.
  useEffect(() => {
    if (!input) { setPreview(null); return; }
    let live = true;
    setPreviewError('');
    const timer = setTimeout(() => certificatesApi.preview(input).then(content => { if (live) setPreview(content); }).catch(e => { if (live) { setPreview(null); setPreviewError(message(e, 'Aperçu impossible.')); } }), 350);
    return () => { live = false; clearTimeout(timer); };
  }, [input]);

  const loadHistory = useCallback(async (append = false, from: CertificateRecord[] = []) => {
    try {
      const before = append && from.length ? from[from.length - 1].createdAt : undefined;
      const data = await certificatesApi.list({ ...(historySearch.trim() ? { search: historySearch.trim() } : {}), ...(before ? { before } : {}) });
      setHistory(append ? [...from, ...data.items] : data.items); setMore(data.more);
    } catch (e) { setError(message(e, 'Chargement du registre impossible.')); }
  }, [historySearch]);
  useEffect(() => { const timer = setTimeout(() => void loadHistory(), 300); return () => clearTimeout(timer); }, [loadHistory]);

  const choose = (row: CertificateStudent) => {
    setStudent(row); setResults([]); setSearch(''); setNotice(''); setError('');
    setForm(current => ({ ...current, academicYearId: row.years[0]?.id || '' }));
  };

  const create = async (mode: 'pdf' | 'print') => {
    if (!input) return;
    setBusy(mode); setError(''); setNotice('');
    try {
      if (mode === 'print') {
        let number = '';
        await printCertificate(async () => { const document = await certificatesApi.create(input); number = document.certificate.number; return document; });
        setNotice(`Certificat ${number} établi.`);
      } else {
        const document = await certificatesApi.create(input);
        await downloadCertificate(document);
        setNotice(`Certificat ${document.certificate.number} établi et téléchargé.`);
      }
      setStudent(null); setForm({ academicYearId: '', purpose: '', note: '', place: 'Dakar', issuedOn: today() });
      await loadHistory();
    } catch (e) { setError(message(e, 'Le certificat n’a pas pu être établi.')); }
    finally { setBusy(''); }
  };

  const reprint = async (row: CertificateRecord, mode: 'pdf' | 'print') => {
    setBusy(`${row.id}:${mode}`); setError('');
    try {
      if (mode === 'print') await printCertificate(() => certificatesApi.document(row.id));
      else await downloadCertificate(await certificatesApi.document(row.id));
    } catch (e) { setError(message(e, 'Certificat indisponible.')); }
    finally { setBusy(''); }
  };

  const confirmCancel = async () => {
    if (!cancelling) return;
    setBusy('cancel'); setError('');
    try {
      await certificatesApi.cancel(cancelling.id, reason);
      setNotice(`Certificat ${cancelling.number} annulé.`); setCancelling(null); setReason('');
      await loadHistory();
    } catch (e) { setError(message(e, 'Annulation impossible.')); }
    finally { setBusy(''); }
  };

  const previewHtml = preview ? certificateHtml(preview, { signerName: preview.signerName, signerTitle: preview.signerTitle }) : '';
  const field = 'mt-1 block w-full rounded-lg border border-stone-300 p-2 text-sm';

  if (rights['certificates.create'] === false) return <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">Vous n’avez pas le droit d’établir des certificats de scolarité. L’administrateur peut vous l’accorder dans Fonctionnalités → Droits d’accès.</p>;

  return <div className="space-y-5">
    <div>
      <h1 className="flex items-center gap-2 text-xl font-bold text-stone-900"><Award className="h-6 w-6 text-emerald-700"/>Certificats de scolarité</h1>
      <p className="text-sm text-stone-500">Choisissez un élève : le certificat se remplit avec son dossier. Chaque certificat est numéroté, porte le cachet et la signature de l’école et se vérifie avec son QR code.</p>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

    <div className="grid gap-5 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <h3 className="text-lg font-bold text-stone-900">Nouveau certificat</h3>
        {!student ? <div className="relative">
          <label className="block text-sm font-semibold">Élève
            <span className="relative mt-1 block"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-stone-400"/>
              <input type="search" autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder="Nom, prénom ou matricule" className="block w-full rounded-lg border border-stone-300 p-2 pl-8 text-sm"/></span></label>
          {searching && <p className="mt-2 text-xs text-stone-500">Recherche…</p>}
          {search.trim().length >= 2 && !searching && !results.length && <p className="mt-2 text-xs text-stone-500">Aucun élève trouvé.</p>}
          {results.length > 0 && <ul className="mt-2 max-h-80 divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">{results.map(row => <li key={row.id}>
            <button type="button" onClick={() => choose(row)} disabled={!row.years.length} className="w-full px-3 py-2 text-left hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50">
              <p className="font-semibold text-stone-900">{row.firstName} {row.lastName}</p>
              <p className="text-xs text-stone-500">{row.matricule} · {row.years[0] ? `${row.years[0].classroom} (${row.years[0].name})` : 'aucune inscription'}{row.departure ? ` · parti le ${shortDate(row.departure.departedOn)}` : ''}</p>
            </button></li>)}</ul>}
        </div> : <div className="flex items-start justify-between gap-3 rounded-xl bg-emerald-50 p-3">
          <div><p className="font-bold text-stone-900">{student.firstName} {student.lastName}</p><p className="text-xs text-stone-600">{student.matricule} · né{student.gender === 'FEMALE' ? 'e' : ''} le {shortDate(student.dateOfBirth)}{student.placeOfBirth ? ` à ${student.placeOfBirth}` : ''}</p></div>
          <button type="button" onClick={() => setStudent(null)} className="rounded-lg p-1 text-stone-500 hover:bg-white" aria-label="Changer d’élève"><X className="h-4 w-4"/></button>
        </div>}

        {student && <>
          <label className="block text-sm font-semibold">Année scolaire
            <select value={form.academicYearId} onChange={e => setForm({ ...form, academicYearId: e.target.value })} className={field}>
              {student.years.map(year => <option key={year.id} value={year.id}>{year.name} — {year.classroom}{year.isCurrent ? ' (année en cours)' : ''}</option>)}
            </select></label>
          <label className="block text-sm font-semibold">Motif de la demande (facultatif)
            <input list="certificate-purposes" value={form.purpose} maxLength={200} onChange={e => setForm({ ...form, purpose: e.target.value })} placeholder="Pour servir et valoir ce que de droit" className={field}/>
            <datalist id="certificate-purposes">{PURPOSES.map(item => <option key={item} value={item}/>)}</datalist></label>
          <label className="block text-sm font-semibold">Mention complémentaire (facultatif)
            <textarea value={form.note} maxLength={600} rows={2} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="Ex. : L’élève suit également le programme de mémorisation du Coran." className={field}/></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-semibold">Fait à<input value={form.place} maxLength={60} onChange={e => setForm({ ...form, place: e.target.value })} className={field}/></label>
            <label className="block text-sm font-semibold">Le<input type="date" max={today()} value={form.issuedOn} onChange={e => setForm({ ...form, issuedOn: e.target.value })} className={field}/></label>
          </div>
          {previewError && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{previewError}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void create('pdf')} disabled={!preview || Boolean(busy)} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"><Download className="h-4 w-4"/>{busy === 'pdf' ? 'Création…' : 'Créer et télécharger (PDF)'}</button>
            <button type="button" onClick={() => void create('print')} disabled={!preview || Boolean(busy)} className="inline-flex items-center gap-2 rounded-xl border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"><Printer className="h-4 w-4"/>{busy === 'print' ? 'Création…' : 'Créer et imprimer'}</button>
          </div>
          <p className="text-xs text-stone-500">Le numéro est attribué à la création et le certificat est inscrit au registre ci-dessous.</p>
        </>}
      </section>

      <section className="rounded-2xl border border-stone-200 bg-stone-100 p-3 shadow-sm">
        {previewHtml
          ? <iframe title="Aperçu du certificat" srcDoc={previewHtml} className="h-[80vh] min-h-[600px] w-full rounded-xl bg-white"/>
          : <div className="flex h-full min-h-[300px] items-center justify-center p-6 text-center text-sm text-stone-500">L’aperçu du certificat s’affiche ici dès que vous choisissez un élève.</div>}
      </section>
    </div>

    <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold text-stone-900">Registre des certificats</h3>
        <input type="search" value={historySearch} onChange={e => setHistorySearch(e.target.value)} placeholder="N°, nom ou matricule" className="rounded-lg border border-stone-300 p-2 text-sm"/>
      </div>
      {!history.length && <p className="mt-4 text-sm text-stone-500">Aucun certificat pour le moment.</p>}
      <ul className="mt-3 divide-y divide-stone-100">{history.map(row => <li key={row.id} className="flex flex-wrap items-center gap-3 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-stone-900"><span className="font-mono text-emerald-800">{row.number}</span> · {row.studentName}</p>
          <p className="text-xs text-stone-500">{row.matricule} · {row.classroomName || '—'} · {row.academicYearName} · délivré le {shortDate(row.issuedOn)} par {row.createdByName}{row.purpose ? ` · ${row.purpose}` : ''}</p>
          {row.cancelledAt && <p className="text-xs text-rose-700">Annulé le {shortDate(row.cancelledAt)}{row.cancelledByName ? ` par ${row.cancelledByName}` : ''} : {row.cancellationReason}</p>}
        </div>
        {row.cancelledAt && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">Annulé</span>}
        <button type="button" onClick={() => void reprint(row, 'print')} disabled={Boolean(busy)} className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-semibold hover:bg-stone-50 disabled:opacity-50"><Printer className="h-4 w-4"/>Imprimer</button>
        <button type="button" onClick={() => void reprint(row, 'pdf')} disabled={Boolean(busy)} className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-semibold hover:bg-stone-50 disabled:opacity-50"><Download className="h-4 w-4"/>PDF</button>
        {rights['certificates.cancel'] && !row.cancelledAt && <button type="button" onClick={() => { setCancelling(row); setReason(''); }} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-50"><Ban className="h-4 w-4"/>Annuler</button>}
      </li>)}</ul>
      {more && <button type="button" onClick={() => void loadHistory(true, history)} className="mt-3 text-sm font-semibold text-emerald-700 hover:underline">Voir les certificats plus anciens</button>}
    </section>

    {cancelling && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <h3 className="text-lg font-bold text-stone-900">Annuler le certificat {cancelling.number}</h3>
        <p className="mt-1 text-sm text-stone-500">{cancelling.studentName}. Le certificat reste au registre ; son QR code indiquera qu’il est annulé.</p>
        <label className="mt-3 block text-sm font-semibold">Motif<textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={500} className={field} placeholder="Ex. : erreur sur la classe, certificat refait."/></label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => setCancelling(null)} className="rounded-xl px-4 py-2 text-sm font-semibold text-stone-600 hover:bg-stone-100">Retour</button>
          <button type="button" onClick={() => void confirmCancel()} disabled={busy === 'cancel' || reason.trim().length < 5} className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50">{busy === 'cancel' ? 'Annulation…' : 'Annuler le certificat'}</button>
        </div>
      </div>
    </div>}
  </div>;
}
