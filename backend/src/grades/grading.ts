// Grading rules of the school (pure functions, unit tested).
// - an evaluation is COMPOSITION_n, DEVOIR_n, EXERCICE_n or INTERROGATION_n (n = 1..12);
// - grades are written on the subject's scale (barème): 30/40, 15/20…;
// - only compositions count in the term report card: subject mark = mean of its compositions brought back
//   to its scale; average = total points / total scales × 10.

export const EXAM_KINDS = ['COMPOSITION', 'DEVOIR', 'EXERCICE', 'INTERROGATION'] as const;
export type ExamKind = typeof EXAM_KINDS[number];
export const MAX_EXAM_NUMBER = 12;
const KIND_LABELS: Record<ExamKind, string> = { COMPOSITION: 'Composition', DEVOIR: 'Devoir', EXERCICE: 'Exercice', INTERROGATION: 'Interrogation' };

/** "DEVOIR_2" → { kind: 'DEVOIR', number: 2 }; anything else → null. */
export function parseExamType(value: unknown): { kind: ExamKind; number: number } | null {
  const match = /^(COMPOSITION|DEVOIR|EXERCICE|INTERROGATION)_(\d{1,2})$/.exec(String(value ?? '').trim().toUpperCase());
  if (!match) return null;
  const number = Number(match[2]);
  if (number < 1 || number > MAX_EXAM_NUMBER) return null;
  return { kind: match[1] as ExamKind, number };
}

/** Older grades were saved as "COMPOSITION", "DEVOIR_1", "INTERRO"… they keep their meaning. */
export function isComposition(examType: string | null | undefined) {
  return /^COMPOSITION(_\d+)?$/.test(String(examType || '').toUpperCase());
}

export function examLabel(examType: string) {
  const parsed = parseExamType(examType);
  if (parsed) return `${KIND_LABELS[parsed.kind]} ${parsed.number}`;
  const legacy = String(examType || '').toUpperCase();
  if (legacy === 'COMPOSITION') return 'Composition';
  if (legacy === 'INTERRO') return 'Interrogation';
  if (legacy.startsWith('DEVOIR')) return `Devoir${legacy.includes('_') ? ' ' + legacy.split('_')[1] : ''}`;
  return examType;
}

/** Spreadsheet wording ("Devoir 2", "compo n°1", "interro", "exo 3") → COMPOSITION_1…; '' → null. */
export function examTypeFromText(text: string): string | null {
  const plain = String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  if (!plain) return null;
  const kind: ExamKind | null = /compo/.test(plain) ? 'COMPOSITION' : /interro/.test(plain) ? 'INTERROGATION'
    : /exer|exo/.test(plain) ? 'EXERCICE' : /devoir/.test(plain) ? 'DEVOIR' : null;
  if (!kind) return null;
  const number = Number(/(\d{1,2})/.exec(plain)?.[1] || 1);
  return number >= 1 && number <= MAX_EXAM_NUMBER ? `${kind}_${number}` : null;
}

/** Appreciation of an average on 10. */
export function appreciationOn10(average: number) {
  if (average >= 8) return 'Très bien';
  if (average >= 7) return 'Bien';
  if (average >= 6) return 'Assez bien';
  if (average >= 5) return 'Passable';
  return 'Insuffisant';
}

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export interface GradeRow { subjectId: string; score: number; maxScore: number; examType: string }
export interface SubjectRow { id: string; name: string; maxScore: number; coefficient: number; domain?: string | null; sortOrder?: number | null }

export interface ReportLine {
  subjectId: string; subjectName: string; domain: string | null; sortOrder: number;
  maxScore: number; coefficient: number; score: number; compositions: number; appreciation: string;
}

/** Term report card from a pupil's grades. Returns null when there is no composition. */
export function computeReport(grades: GradeRow[], subjects: SubjectRow[]) {
  const byId = new Map(subjects.map(subject => [subject.id, subject]));
  const groups = new Map<string, GradeRow[]>();
  for (const grade of grades) {
    if (!isComposition(grade.examType) || !byId.has(grade.subjectId) || !(grade.maxScore > 0)) continue;
    groups.set(grade.subjectId, [...(groups.get(grade.subjectId) || []), grade]);
  }
  if (!groups.size) return null;
  const lines: ReportLine[] = [];
  let totalScore = 0, totalMaxScore = 0, totalCoeff = 0;
  for (const [subjectId, rows] of groups) {
    const subject = byId.get(subjectId)!;
    const scale = subject.maxScore > 0 ? subject.maxScore : 20;
    const coefficient = subject.coefficient > 0 ? subject.coefficient : 1;
    // Each composition brought back to the subject's scale (in case it was written on another one), then averaged.
    const score = rows.reduce((sum, row) => sum + (row.score / row.maxScore) * scale, 0) / rows.length;
    totalScore += score * coefficient;
    totalMaxScore += scale * coefficient;
    totalCoeff += coefficient;
    lines.push({ subjectId, subjectName: subject.name, domain: subject.domain || null, sortOrder: subject.sortOrder ?? 0,
      maxScore: scale, coefficient, score: round2(score), compositions: rows.length, appreciation: appreciationOn10((score / scale) * 10) });
  }
  lines.sort((a, b) => a.sortOrder - b.sortOrder || a.subjectName.localeCompare(b.subjectName, 'fr'));
  const average = (totalScore / totalMaxScore) * 10;
  return { lines, totalScore, totalMaxScore, totalCoeff, average, overallAverage: round2(average), appreciation: appreciationOn10(average) };
}

/** Ranks (ex aequo share a rank), class average, best and lowest — from exact averages. */
export function classStatistics<T extends { id: string; average: number }>(cards: T[]) {
  const sorted = [...cards].sort((a, b) => b.average - a.average);
  const ranks = new Map<string, number>();
  sorted.forEach((card, index) => {
    const previous = sorted[index - 1];
    ranks.set(card.id, previous && Math.abs(previous.average - card.average) < 1e-9 ? ranks.get(previous.id)! : index + 1);
  });
  const averages = cards.map(card => card.average);
  return {
    ranks,
    classAverage: averages.length ? round2(averages.reduce((a, b) => a + b, 0) / averages.length) : 0,
    maxAverage: averages.length ? round2(Math.max(...averages)) : 0,
    minAverage: averages.length ? round2(Math.min(...averages)) : 0,
  };
}
