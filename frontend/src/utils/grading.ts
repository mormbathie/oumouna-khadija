import { t } from '../i18n/index';

/** Evaluation types: COMPOSITION_1, DEVOIR_2, EXERCICE_3, INTERROGATION_1… (only compositions count). */
export const EXAM_KINDS: { value: string; label: string }[] = [
  { value: 'COMPOSITION', label: 'Composition' },
  { value: 'DEVOIR', label: 'Devoir' },
  { value: 'EXERCICE', label: 'Exercice' },
  { value: 'INTERROGATION', label: 'Interrogation' },
];
/** "DEVOIR_2" → "Devoir 2" (older types: "COMPOSITION", "INTERRO"…). */
export function examTypeLabel(examType: string) {
  const match = /^([A-Z]+)(?:_(\d+))?$/.exec(String(examType || ''));
  const kind = EXAM_KINDS.find((item) => item.value === match?.[1] || (match?.[1] === 'INTERRO' && item.value === 'INTERROGATION'));
  return kind ? `${t(kind.label)}${match?.[2] ? ' ' + match[2] : ''}` : examType;
}
