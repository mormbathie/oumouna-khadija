import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { itemLabels, money, programs, transportFees, transportTrips, type SchoolProgram } from '../config/school';
import { OPTION_FIELDS, linesFor, loadFeeGrid } from '../config/feeGrid';
import type { FeeLine } from '../services/api';
export type SchoolOptionsValue = { gender?:string; registrationKind?:'NEW'|'RENEWAL'; supplies?:boolean; fullDay?:boolean; transportZone?: number|null; karate?:boolean; eveningClasses?:boolean; hairCare?:boolean; pharmacyKit?:boolean; emergencyContactName?:string|null; emergencyContactPhone?:string|null; healthNotes?:string|null; schoolItemsProvided?:string|null };
export function SchoolOptions({value, onChange, program = programs[0], disabled=false}: {value:SchoolOptionsValue;onChange:(v:SchoolOptionsValue)=>void;program?:SchoolProgram;level?:string;allowFullDay?:boolean;disabled?:boolean}) {
  const change = (key:keyof SchoolOptionsValue,v:unknown) => onChange({...value,[key]:v});
  const [grid, setGrid] = useState<FeeLine[]>([]);
  useEffect(() => { loadFeeGrid().then(setGrid).catch(() => setGrid([])); }, []);
  const monthly = linesFor(grid, program.id, 'MONTHLY').filter(line => !line.gender || !value.gender || line.gender === value.gender);
  const checked=(value.schoolItemsProvided || '').split(',').filter(Boolean);
  return <section className="space-y-4 rounded-xl border border-amber-100 bg-amber-50/40 p-4">
    <h4 className="text-sm font-bold text-amber-950">{t('School options and information')}</h4>
    <div className="grid gap-3 sm:grid-cols-2">
      {monthly.length ? <GridOptions lines={monthly} value={value} change={change} disabled={disabled}/> : <>
      {program.id==='PRESCHOOL' && <label className="text-xs font-medium">Transport<select disabled={disabled} value={value.transportZone || ''} onChange={e=>change('transportZone',e.target.value ? Number(e.target.value):null)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2.5"><option value="">Sans transport</option>{[1,2,3].map(zone=><option key={zone} value={zone}>{transportTrips[zone]} · {money(transportFees[zone])}/{t('month')}</option>)}</select></label>}
      <div className="space-y-2 pt-2 text-xs">
        {program.id==='PRESCHOOL' && <label className="flex items-center gap-2"><input type="checkbox" disabled={disabled} checked={Boolean(value.eveningClasses)} onChange={e=>change('eveningClasses',e.target.checked)}/>Goûter · 10 000 F/{t('month')}</label>}
        {program.id==='PRESCHOOL' && <label className="flex items-center gap-2"><input type="checkbox" disabled={disabled} checked={Boolean(value.supplies)} onChange={e=>change('supplies',e.target.checked)}/>Cantine · 12 000 F/{t('month')}</label>}
        {program.id!=='PRESCHOOL' && <label className="flex items-center gap-2"><input type="checkbox" disabled={disabled} checked={Boolean(value.karate)} onChange={e=>change('karate',e.target.checked)}/>Taekwondo · 4 000 F/{t('month')}</label>}
        {value.gender === 'FEMALE' && <label className="flex items-center gap-2"><input type="checkbox" disabled={disabled} checked={Boolean(value.hairCare)} onChange={e=>change('hairCare',e.target.checked)}/>Soins capillaires et tresses · 3 000 F/{t('month')}</label>}
        <label className="flex items-center gap-2"><input type="checkbox" disabled={disabled} checked={Boolean(value.pharmacyKit)} onChange={e=>change('pharmacyKit',e.target.checked)}/>Boîte à pharmacie · 2 000 F/{t('month')}</label>
      </div>
      </>}
      <label className="text-xs font-medium">{t('Emergency contact')}<input disabled={disabled} value={value.emergencyContactName || ''} onChange={e=>change('emergencyContactName',e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2.5"/></label>
      <label className="text-xs font-medium">{t('Emergency telephone')}<input disabled={disabled} type="tel" value={value.emergencyContactPhone || ''} onChange={e=>change('emergencyContactPhone',e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2.5"/></label>
      <label className="text-xs font-medium sm:col-span-2">{t('Health information and allergies')}<textarea disabled={disabled} maxLength={2000} value={value.healthNotes || ''} onChange={e=>change('healthNotes',e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2.5"/></label>
    </div>
    {!monthly.length &&     <p className="text-xs text-amber-900">{t('Additional monthly options')}: {money((transportFees[value.transportZone || 0] || 0)+(value.karate ? 4000:0)+(value.eveningClasses ? 10000:0)+(value.supplies ? 12000:0)+(value.hairCare ? 3000:0)+(value.pharmacyKit ? 2000:0))}. {t('Options are billed separately from tuition.')}</p>}
    <div className="space-y-2 border-t border-amber-100 pt-3"><h5 className="text-xs font-bold">Pièces et effets fournis · {t(program.label)}</h5>{program.requiredItems.map(item=><label key={item} className="flex items-center gap-2 text-xs"><input disabled={disabled} type="checkbox" checked={checked.includes(item)} onChange={e=>change('schoolItemsProvided',(e.target.checked ? [...checked,item]:checked.filter(i=>i!==item)).join(','))}/>{t(itemLabels[item])}</label>)}</div>
  </section>;
}

/** Monthly options of the programme's fee grid: ticked per pupil; "Inclus" lines are listed for information. */
function GridOptions({ lines, value, change, disabled }: { lines: FeeLine[]; value: SchoolOptionsValue; change: (key: keyof SchoolOptionsValue, v: unknown) => void; disabled: boolean }) {
  const optional = lines.filter(line => line.mode === 'OPTIONAL' && line.optionKey);
  const included = lines.filter(line => line.mode === 'INCLUDED');
  const extra = optional.reduce((sum, line) => {
    if (line.optionKey === 'transport') return sum + (value.transportZone ? (value.transportZone === 1 ? line.amount : Math.round(line.amount / 2)) : 0);
    return sum + ((value as any)[OPTION_FIELDS[line.optionKey!]] ? line.amount : 0);
  }, 0);
  return <div className="space-y-3 text-xs sm:col-span-2">
    {included.length > 0 && <p className="rounded-lg bg-white/70 p-2.5 text-slate-600"><b className="text-slate-800">Compris chaque mois :</b> {included.map(line => `${line.label} (${money(line.amount)})`).join(' · ')}</p>}
    {optional.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{optional.map(line => line.optionKey === 'transport'
      ? <label key={line.label} className="font-medium">{line.label}<select disabled={disabled} value={value.transportZone || ''} onChange={e => change('transportZone', e.target.value ? Number(e.target.value) : null)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2.5"><option value="">Sans transport</option>{[1, 2, 3].map(zone => <option key={zone} value={zone}>{transportTrips[zone]} · {money(zone === 1 ? line.amount : Math.round(line.amount / 2))}/{t('month')}</option>)}</select></label>
      : <label key={line.label} className="flex items-center gap-2 pt-1"><input type="checkbox" disabled={disabled} checked={Boolean((value as any)[OPTION_FIELDS[line.optionKey!]])} onChange={e => change(OPTION_FIELDS[line.optionKey!] as keyof SchoolOptionsValue, e.target.checked)}/>{line.label} · {money(line.amount)}/{t('month')}</label>)}</div>}
    {optional.length > 0 && <p className="text-amber-900">Options choisies : <b>{money(extra)}</b> par mois, ajoutées à la mensualité.</p>}
  </div>;
}
