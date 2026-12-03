import { netBy, regimeSplit, schoolYearMonths, monthKey } from './dashboard-overview';

describe('Tableau de bord — synthèse', () => {
  it('liste les mois de l’année scolaire jusqu’au mois courant', () => {
    expect(schoolYearMonths(new Date('2026-09-01'), new Date('2027-07-31'), new Date('2026-12-03'))).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    expect(schoolYearMonths(new Date('2026-09-01'), new Date('2027-07-31'), new Date('2027-09-15')).at(-1)).toBe('2027-07');
  });
  it('calcule les encaissements nets par mois, remboursements déduits', () => {
    const rows = netBy(['2026-11', '2026-12'], [{ amount: 1000, paymentDate: new Date('2026-11-30T23:00:00Z') }, { amount: 500, paymentDate: new Date('2026-12-01') }, { amount: 9, paymentDate: new Date('2026-08-01') }],
      [{ amount: 200, refundedOn: new Date('2026-12-02') }], monthKey);
    expect(rows).toEqual([{ key: '2026-11', amount: 1000 }, { key: '2026-12', amount: 300 }]);
  });
  it('compte les internes quelle que soit leur classe', () => {
    expect(regimeSplit([{ isBoarder: true, program: 'PRESCHOOL' }, { isBoarder: false, program: 'PRESCHOOL' }, { isBoarder: false, program: 'FRANCO_ARAB_BOARDING' }, { isBoarder: true, program: 'FRANCO_ARAB_BOARDING' }]))
      .toEqual({ preschool: 1, elementary: 1, boarders: 2 });
  });
});
