import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download, MessageCircle, Phone, Printer, Search, UsersRound } from 'lucide-react';
import { apeApi, type ApeDirectory } from '../services/api';
import { printSchoolDocument, escapeHtml } from '../utils/schoolDocuments';
import { whatsappDigits } from '../components/ParentAccess';

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Parents' association board: every parent and guardian of the pupils enrolled, with phones, children and classes. */
export function ApeParentsPage() {
  const [data, setData] = useState<ApeDirectory | null>(null);
  const [yearId, setYearId] = useState('');
  const [search, setSearch] = useState('');
  const [classroom, setClassroom] = useState('');
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    apeApi.parents(yearId || undefined).then(result => { setData(result); setError(''); }).catch(e => setError(e.response?.data?.message || 'Chargement impossible.'));
  }, [yearId]);

  const parents = useMemo(() => {
    const term = normalize(search.trim());
    return (data?.parents || []).filter(parent => (!classroom || parent.children.some(child => child.classroom === classroom))
      && (!term || normalize(`${parent.name} ${parent.phone} ${parent.whatsappPhone || ''} ${parent.children.map(child => `${child.name} ${child.classroom}`).join(' ')}`).includes(term)));
  }, [data, search, classroom]);

  const exportExcel = async () => {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await apeApi.exportParents(data?.year.id));
      const link = document.createElement('a'); link.href = url; link.download = `parents-d-eleves-${data?.year.name || ''}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e: any) { setError(e.response?.data?.message || 'Export impossible.'); }
    finally { setExporting(false); }
  };

  const print = () => {
    if (!data) return;
    const rows = parents.map(parent => `<tr><td><b>${escapeHtml(parent.name)}</b></td><td>${escapeHtml(parent.phone)}${parent.whatsappPhone ? `<br><small>WhatsApp : ${escapeHtml(parent.whatsappPhone)}</small>` : ''}</td><td>${parent.children
      .filter(child => !classroom || child.classroom === classroom).map(child => `${escapeHtml(child.name)} — ${escapeHtml(child.classroom)} <small>(${escapeHtml(child.relation)})</small>`).join('<br>')}</td></tr>`).join('');
    printSchoolDocument(`Parents d’élèves${classroom ? ` — ${classroom}` : ''}`, `<p class="muted">${parents.length} parents et tuteurs</p><table><thead><tr><th>Parent / tuteur</th><th>Téléphone</th><th>Enfants et classes</th></tr></thead><tbody>${rows}</tbody></table>`, data.year.name);
  };

  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <Link to="/ape" className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"><ArrowLeft className="h-4 w-4"/>Association des parents</Link>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold text-stone-900"><UsersRound className="h-6 w-6 text-teal-700"/>Parents d’élèves</h1>
        <p className="text-sm text-stone-500">Tous les parents et tuteurs des élèves inscrits{data ? ` en ${data.year.name}` : ''}, avec leurs enfants et leurs classes.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={print} disabled={!data} className="inline-flex items-center gap-2 rounded-xl border border-stone-300 px-3 py-2 text-sm font-semibold hover:bg-stone-50 disabled:opacity-50"><Printer className="h-4 w-4"/>Imprimer</button>
        <button type="button" onClick={() => void exportExcel()} disabled={!data || exporting} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"><Download className="h-4 w-4"/>{exporting ? 'Export…' : 'Excel'}</button>
      </div>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

    {data && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <div className="rounded-2xl border border-stone-200 bg-white p-4"><p className="text-xs text-stone-500">Parents et tuteurs</p><p className="text-2xl font-black text-stone-900">{data.totals.parents}</p></div>
      <div className="rounded-2xl border border-stone-200 bg-white p-4"><p className="text-xs text-stone-500">Élèves inscrits</p><p className="text-2xl font-black text-stone-900">{data.totals.pupils}</p></div>
      <div className="col-span-2 rounded-2xl border border-stone-200 bg-white p-4 sm:col-span-1"><p className="text-xs text-stone-500">Affichés</p><p className="text-2xl font-black text-teal-700">{parents.length}</p></div>
    </div>}

    <div className="grid gap-3 rounded-2xl border border-stone-200 bg-white p-4 sm:grid-cols-[1fr_auto_auto]">
      <label className="relative block"><span className="sr-only">Rechercher</span><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-stone-400"/>
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Nom du parent, de l’enfant ou téléphone" className="w-full rounded-lg border border-stone-300 p-2.5 pl-9 text-sm"/></label>
      <select value={classroom} onChange={e => setClassroom(e.target.value)} aria-label="Classe" className="rounded-lg border border-stone-300 p-2.5 text-sm">
        <option value="">Toutes les classes</option>{data?.classrooms.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
      <select value={data?.year.id || ''} onChange={e => setYearId(e.target.value)} aria-label="Année scolaire" className="rounded-lg border border-stone-300 p-2.5 text-sm">
        {data?.years.map(year => <option key={year.id} value={year.id}>{year.name}{year.isCurrent ? ' (en cours)' : ''}</option>)}
      </select>
    </div>

    {!data && !error && <p role="status" className="text-sm text-stone-500">Chargement…</p>}
    {data && !parents.length && <p className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">Aucun parent ne correspond à la recherche.</p>}
    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{parents.map(parent => {
      const whatsapp = whatsappDigits(parent.whatsappPhone) || whatsappDigits(parent.phone);
      return <li key={parent.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><p className="font-bold text-stone-900">{parent.name}</p><p className="text-xs text-stone-500">{parent.phone}{parent.whatsappPhone ? ` · WhatsApp ${parent.whatsappPhone}` : ''}</p></div>
          <div className="flex shrink-0 gap-1">
            <a href={`tel:${parent.phone.replace(/[^\d+]/g, '')}`} aria-label={`Appeler ${parent.name}`} className="rounded-lg border border-stone-200 p-2 text-stone-600 hover:bg-stone-50"><Phone className="h-4 w-4"/></a>
            {whatsapp && <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${parent.name}`} className="rounded-lg border border-green-200 p-2 text-green-700 hover:bg-green-50"><MessageCircle className="h-4 w-4"/></a>}
          </div>
        </div>
        <ul className="mt-3 space-y-1 border-t border-stone-100 pt-2 text-sm">{parent.children.map(child => <li key={child.id} className={`flex items-start justify-between gap-2 ${classroom && child.classroom !== classroom ? 'text-stone-400' : ''}`}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{child.name} <span className="text-xs text-stone-400">({child.relation})</span></span><span className="shrink-0 whitespace-nowrap rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-800">{child.classroom || '—'}</span>
        </li>)}</ul>
      </li>;
    })}</ul>
  </div>;
}
