import { appreciationOn10, classStatistics, exAequoIds, computeReport, examLabel, examTypeFromText, isComposition, parseExamType } from './grading';

describe('grading', () => {
  const subjects = [
    { id: 'res', name: 'Maths ressources', maxScore: 40, coefficient: 1, domain: 'Mathématiques', sortOrder: 1 },
    { id: 'comp', name: 'Maths compétences', maxScore: 20, coefficient: 1, domain: 'Mathématiques', sortOrder: 2 },
    { id: 'eps', name: 'EPS', maxScore: 10, coefficient: 1, sortOrder: 3 },
  ];

  it('reads evaluation types', () => {
    expect(parseExamType('DEVOIR_2')).toEqual({ kind: 'DEVOIR', number: 2 });
    expect(parseExamType('composition_12')).toEqual({ kind: 'COMPOSITION', number: 12 });
    for (const bad of ['DEVOIR', 'DEVOIR_0', 'DEVOIR_13', 'INTERRO_1', 'BAC_1', '']) expect(parseExamType(bad)).toBeNull();
    expect(isComposition('COMPOSITION_1')).toBe(true);
    expect(isComposition('COMPOSITION')).toBe(true);
    expect(isComposition('DEVOIR_1')).toBe(false);
    expect(examLabel('EXERCICE_3')).toBe('Exercice 3');
    expect(examTypeFromText('Devoir n°2')).toBe('DEVOIR_2');
    expect(examTypeFromText('Compo')).toBe('COMPOSITION_1');
    expect(examTypeFromText('interro 4')).toBe('INTERROGATION_4');
    expect(examTypeFromText('Exo 3')).toBe('EXERCICE_3');
    expect(examTypeFromText('Bac blanc')).toBeNull();
  });

  it('computes the average on 10 from compositions only', () => {
    const report = computeReport([
      { subjectId: 'res', score: 30, maxScore: 40, examType: 'COMPOSITION_1' },
      { subjectId: 'comp', score: 15, maxScore: 20, examType: 'COMPOSITION_1' },
      { subjectId: 'eps', score: 8, maxScore: 10, examType: 'COMPOSITION_1' },
      { subjectId: 'res', score: 0, maxScore: 40, examType: 'DEVOIR_1' },
    ], subjects)!;
    expect(report.totalScore).toBe(53);
    expect(report.totalMaxScore).toBe(70);
    expect(report.overallAverage).toBe(7.57);
    expect(report.appreciation).toBe('Bien');
    expect(report.lines.map(line => line.subjectName)).toEqual(['Maths ressources', 'Maths compétences', 'EPS']);
  });

  it('averages several compositions on the subject scale', () => {
    const report = computeReport([
      { subjectId: 'res', score: 20, maxScore: 40, examType: 'COMPOSITION_1' },
      { subjectId: 'res', score: 15, maxScore: 20, examType: 'COMPOSITION_2' }, // written on 20: 30/40
    ], subjects)!;
    expect(report.lines[0].score).toBe(25);
    expect(report.totalMaxScore).toBe(40);
  });

  it('refuses a report card without composition', () => {
    expect(computeReport([{ subjectId: 'res', score: 30, maxScore: 40, examType: 'DEVOIR_1' }], subjects)).toBeNull();
  });

  it('gives appreciations, ranks and class statistics', () => {
    expect([8, 7, 6, 5, 4.99].map(appreciationOn10)).toEqual(['Très bien', 'Bien', 'Assez bien', 'Passable', 'Insuffisant']);
    const stats = classStatistics([{ id: 'a', average: 53 / 7 }, { id: 'b', average: 5 }, { id: 'c', average: 5 }]);
    expect([stats.ranks.get('a'), stats.ranks.get('b'), stats.ranks.get('c')]).toEqual([1, 2, 2]);
    expect(stats.maxAverage).toBe(7.57);
    expect(stats.minAverage).toBe(5);
  });

  it('ranks ex aequo the averages equal as printed', () => {
    const stats = classStatistics([{ id: 'a', average: 22 / 3 }, { id: 'b', average: 7.33 }, { id: 'c', average: 9 }, { id: 'd', average: 6 }]);
    expect(['c', 'a', 'b', 'd'].map(id => stats.ranks.get(id))).toEqual([1, 2, 2, 4]);
    const tied = exAequoIds(['a', 'b', 'c', 'd'].map(id => ({ id, rank: stats.ranks.get(id)!, pool: '' })));
    expect([...tied].sort()).toEqual(['a', 'b']);
    // Ranks of two groups of one class are apart: rank 1 in each group is no tie.
    expect(exAequoIds([{ id: 'x', rank: 1, pool: 'girls' }, { id: 'y', rank: 1, pool: 'boys' }]).size).toBe(0);
  });
});
