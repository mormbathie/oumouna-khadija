import { buildQuran, stripBasmala } from './quran.service';

const BASMALA = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';

describe('Quran reader', () => {
  it('shows the basmala as a header, never inside the first verse (except Al-Fatiha and At-Tawba)', () => {
    expect(stripBasmala(2, 1, `${BASMALA} الٓمٓ`, BASMALA)).toBe('الٓمٓ');
    expect(stripBasmala(1, 1, BASMALA, BASMALA)).toBe(BASMALA);
    expect(stripBasmala(9, 1, 'بَرَآءَةٌ', BASMALA)).toBe('بَرَآءَةٌ');
    expect(stripBasmala(2, 2, `${BASMALA} x`, BASMALA)).toBe(`${BASMALA} x`);
  });

  it('refuses an incomplete edition rather than showing a broken Mushaf', () => {
    expect(() => buildQuran({ data: { surahs: [] } }, { data: { surahs: [] } })).toThrow(/incomplète/);
  });
});
