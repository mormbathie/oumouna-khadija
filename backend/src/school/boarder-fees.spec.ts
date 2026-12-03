import { registrationAdjustment, registrationSnapshot, schoolFees, setFeeGrid, FeeGridLine } from './school-options';

const line = (program: string, kind: FeeGridLine['kind'], label: string, amount: number, extra: Partial<FeeGridLine> = {}): FeeGridLine => ({ program, kind, label, amount, mode: 'INCLUDED', ...extra });
// Production grid (December 2026): boarding 160 000 registration, 91 000 monthly (+3 000 hair care for girls).
const boardingGrid = (program: string) => [
  line(program, 'REGISTRATION', 'Droits', 80000), line(program, 'REGISTRATION', 'Uniforme', 25000), line(program, 'REGISTRATION', 'Lit', 30000),
  line(program, 'REGISTRATION', 'Taekwondo', 5000), line(program, 'REGISTRATION', 'Goûter', 10000), line(program, 'REGISTRATION', 'Kimono', 10000),
  line(program, 'MONTHLY', 'Scolarité', 75000), line(program, 'MONTHLY', 'Taekwondo', 4000, { optionKey: 'karate' }), line(program, 'MONTHLY', 'Goûter', 10000, { optionKey: 'eveningClasses' }),
  line(program, 'MONTHLY', 'Pharmacie', 2000, { optionKey: 'pharmacyKit' }), line(program, 'MONTHLY', 'Soin', 3000, { gender: 'FEMALE', optionKey: 'hairCare' }),
];
const preschool = { program: 'PRESCHOOL', level: 'GS', registrationFee: 43000, monthlyTuition: 12000 };
const elementary = { program: 'FRANCO_ARAB_BOARDING', level: 'CI', registrationFee: 160000, monthlyTuition: 91000 };

describe('Tarif des internes', () => {
  afterEach(() => setFeeGrid([]));

  describe('avec la grille tarifaire', () => {
    beforeEach(() => setFeeGrid([...boardingGrid('FRANCO_ARAB_BOARDING'), ...boardingGrid('DAARA_BOARDING'),
      line('PRESCHOOL', 'REGISTRATION', 'Droits', 43000), line('PRESCHOOL', 'MONTHLY', 'Mensualité', 12000)]));

    it.each([preschool, elementary])('facture 160 000 / 91 000 garçon / 94 000 fille en $program', classroom => {
      expect(schoolFees({ isBoarder: true, gender: 'MALE' }, classroom)).toEqual({ registrationFee: 160000, monthlyTuition: 91000 });
      expect(schoolFees({ isBoarder: true, gender: 'FEMALE' }, classroom)).toEqual({ registrationFee: 160000, monthlyTuition: 94000 });
    });
    it('laisse l’externe du préscolaire au tarif de sa classe', () => {
      expect(schoolFees({ isBoarder: false, gender: 'FEMALE' }, preschool)).toEqual({ registrationFee: 43000, monthlyTuition: 12000 });
    });
    it('ajuste la facture d’inscription quand un élève du préscolaire passe à l’internat', () => {
      const current = { gender: 'MALE', isBoarder: false };
      const invoice = { amount: 43000, registrationOptions: registrationSnapshot(current) };
      expect(registrationAdjustment(current, { ...current, isBoarder: true }, preschool, preschool, invoice)).toMatchObject({ delta: 117000, registrationFee: 160000 });
    });
    it('corrige une ancienne facture d’interne du préscolaire facturée au tarif de la classe', () => {
      const current = { gender: 'FEMALE', isBoarder: true };
      const invoice = { amount: 43000, registrationOptions: JSON.stringify({ fullDay: false, supplies: false, karate: false, transportZone: null, registrationKind: 'NEW' }) };
      expect(registrationAdjustment(current, current, preschool, preschool, invoice)).toMatchObject({ delta: 117000, registrationFee: 160000 });
    });
  });

  it('applique aussi le tarif sans grille', () => {
    expect(schoolFees({ isBoarder: true, gender: 'FEMALE' }, preschool)).toEqual({ registrationFee: 160000, monthlyTuition: 94000 });
    expect(schoolFees({ isBoarder: true, gender: 'MALE' }, preschool)).toEqual({ registrationFee: 160000, monthlyTuition: 91000 });
  });
});
