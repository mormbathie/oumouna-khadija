import { feeGridApi } from '../services/api';
import type { FeeLine } from '../services/api';

export const FEE_KIND_LABELS: Record<FeeLine['kind'], string> = { REGISTRATION: 'Inscription', RENEWAL: 'Réinscription', MONTHLY: 'Mensualité' };
export const OPTION_LABELS: Record<string, string> = { transport: 'Transport', eveningClasses: 'Goûter', supplies: 'Cantine', karate: 'Taekwondo', hairCare: 'Soin capillaire', pharmacyKit: 'Boîte à pharmacie' };
// Student fields set by each option at enrolment.
export const OPTION_FIELDS: Record<string, string> = { transport: 'transportZone', eveningClasses: 'eveningClasses', supplies: 'supplies', karate: 'karate', hairCare: 'hairCare', pharmacyKit: 'pharmacyKit' };

let cache: Promise<FeeLine[]> | null = null;
/** Price list shared by the enrolment form and printouts; reset after the administrator saves it. */
export function loadFeeGrid(force = false) {
  if (!cache || force) cache = feeGridApi.list().then(data => data.lines).catch(error => { cache = null; throw error; });
  return cache;
}
export const linesFor = (lines: FeeLine[], program?: string, kind?: FeeLine['kind']) => lines.filter(line => line.program === program && (!kind || line.kind === kind));
export const includedTotal = (lines: FeeLine[], gender?: string) => lines.filter(line => line.mode === 'INCLUDED' && (!line.gender || line.gender === gender)).reduce((sum, line) => sum + line.amount, 0);
