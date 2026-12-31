import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { SchoolHeader } from '../components/SchoolHeader';
import { programs, money, itemLabels } from '../config/school';
import { printSchoolInformation, schoolNotes } from '../utils/schoolDocuments';
import { includedTotal, linesFor, loadFeeGrid, FEE_KIND_LABELS } from '../config/feeGrid';
import type { FeeLine } from '../services/api';
import { ReceiptStampSettings } from '../components/ReceiptStampSettings';
import { SchoolSettingsPanel } from '../components/SchoolSettingsPanel';
import { useAuth } from '../auth/AuthContext';

const KINDS: FeeLine['kind'][] = ['REGISTRATION', 'RENEWAL', 'MONTHLY'];

/** School information and fees, read from the price list set by the administrator. */
export function SchoolInformationPage() {
  const [grid, setGrid] = useState<FeeLine[]>([]);
  useEffect(() => { loadFeeGrid().then(setGrid).catch(() => setGrid([])); }, []);
  const { hasRole } = useAuth();
  return <div className="mx-auto max-w-6xl space-y-6">
    {hasRole(['ADMIN', 'DIRECTEUR']) && <><SchoolSettingsPanel /><ReceiptStampSettings /></>}
    <div className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-8"><SchoolHeader title={t('School information and fees')} year="2026/2027"/><div className="mt-5 flex justify-end"><button onClick={() => void printSchoolInformation()} className="rounded-lg bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white">{t('Print school information')}</button></div></div>
    <div className="grid gap-4 lg:grid-cols-2">{programs.map(p => {
      const has = linesFor(grid, p.id).length > 0;
      return <article key={p.id} className="rounded-2xl border border-stone-200 bg-white p-5">
        <h3 className="text-lg font-bold text-amber-950">{t(p.label)}</h3><p className="mt-1 text-sm text-stone-500">{t(p.hours)}</p>
        {!has ? <p className="mt-3 text-sm text-stone-400">Tarifs non renseignés.</p> : KINDS.map(kind => { const lines = linesFor(grid, p.id, kind); if (!lines.length) return null;
          const boys = includedTotal(lines, 'MALE'), girls = includedTotal(lines, 'FEMALE');
          return <div key={kind} className="mt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">{FEE_KIND_LABELS[kind]}</p>
            <ul className="mt-1 divide-y divide-stone-100 text-sm">{lines.map(line => <li key={line.label + (line.gender || '')} className="flex justify-between gap-3 py-1"><span>{line.label}{line.mode === 'OPTIONAL' ? <span className="text-stone-400"> · option</span> : ''}{line.gender === 'FEMALE' ? <span className="text-stone-400"> · filles</span> : line.gender === 'MALE' ? <span className="text-stone-400"> · garçons</span> : ''}</span><span className="tabular-nums">{money(line.amount)}</span></li>)}</ul>
            <p className="mt-1 flex justify-between rounded-lg bg-amber-50 px-2 py-1.5 text-sm font-bold"><span>Total{boys !== girls ? ' garçons / filles' : ''}</span><span>{boys !== girls ? `${money(boys)} / ${money(girls)}` : money(boys)}</span></p>
          </div>; })}
        <p className="mt-4 text-xs text-stone-500">{t('Required items')} : {p.requiredItems.map(item => t(itemLabels[item])).join(', ')}</p>
      </article>; })}</div>
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5"><h3 className="font-bold text-amber-950">{t('Important information')}</h3><ul className="mt-3 space-y-2 text-sm text-amber-900">{schoolNotes().map(note => <li key={note}>• {t(note)}</li>)}<li>• Transport : aller seul ou retour seul à moitié prix.</li></ul></section>
  </div>;
}
