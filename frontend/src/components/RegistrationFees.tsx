import { useEffect, useState } from 'react';
import { studentsApi } from '../services/api';
import { money } from '../config/school';
import { t } from '../i18n';
import type { SchoolOptionsValue } from './SchoolOptions';
export function RegistrationFees({ value, classroomId, studentId, isBoarder }: { value: SchoolOptionsValue; classroomId?: string; studentId?: string; isBoarder?: boolean }) {
  const [fees, setFees] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setFees(null); setError('');
    if (!classroomId) return;
    studentsApi.quote({ classroomId, studentId, isBoarder: typeof isBoarder === 'boolean' ? isBoarder : undefined, gender: value.gender, registrationKind: value.registrationKind || 'NEW', fullDay: false, supplies: !!value.supplies, karate: !!value.karate, eveningClasses: !!value.eveningClasses, hairCare: !!value.hairCare, pharmacyKit: !!value.pharmacyKit, transportZone: value.transportZone ?? null })
      .then(data => { if (active) setFees(data); })
      .catch(e => { if (active) setError(e.response?.data?.message || t('Unable to calculate fees')); });
    return () => { active = false; };
  }, [classroomId, studentId, isBoarder, value.gender, value.registrationKind, value.supplies, value.karate, value.eveningClasses, value.hairCare, value.pharmacyKit, value.transportZone]);
  return <div aria-live="polite" className="rounded-lg bg-amber-50 p-3 text-sm">
    {error ? <p className="text-rose-700">{error}</p> : fees ? <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><p className="font-semibold">{value.registrationKind === 'RENEWAL' ? 'Réinscription' : 'Inscription'} : {money(fees.registrationFee)}</p>
          {fees.registrationLines?.length > 1 && <ul className="mt-1 space-y-0.5 text-xs text-stone-600">{fees.registrationLines.map((line: any) => <li key={line.label} className="flex justify-between gap-2"><span>{line.label}</span><span>{money(line.amount)}</span></li>)}</ul>}</div>
        <div><p className="font-semibold">{t('Monthly tuition')} : {money(fees.monthlyTuition)}</p>
          {fees.monthlyLines?.length > 1 && <ul className="mt-1 space-y-0.5 text-xs text-stone-600">{fees.monthlyLines.map((line: any) => <li key={line.label} className="flex justify-between gap-2"><span>{line.label}{line.included ? '' : ' (option)'}</span><span>{money(line.amount)}</span></li>)}</ul>}</div>
      </div>
      {fees.projectedAmount!==null && fees.projectedAmount!==undefined && <p className="mt-2">{t('Invoice amount')}: {money(fees.projectedAmount)} · {t('Total paid')}: {money(fees.paidAmount)} · {t('Balance due')}: {money(fees.projectedBalance)}</p>}
      <p className="mt-1 text-xs text-stone-500">Montants calculés selon la grille tarifaire. Les paiements déjà enregistrés sont conservés.</p></> : <p>{t('Choose a class to calculate fees')}</p>}
  </div>;
}
