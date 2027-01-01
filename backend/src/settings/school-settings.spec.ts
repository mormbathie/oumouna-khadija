import { arabicPosition, frenchSubjectName, rankShown, sortArabic, DEFAULT_SCHOOL_SETTINGS } from './school-settings';

describe('school settings', () => {
  it('shows the rank up to the chosen rank, every rank with 0', () => {
    expect([1, 2, 3, 4].map(rank => rankShown(rank, 3))).toEqual([true, true, true, false]);
    expect(rankShown(25, 0)).toBe(true);
    expect([5, 6].map(rank => rankShown(rank, DEFAULT_SCHOOL_SETTINGS.rankShownUpTo))).toEqual([true, false]);
    expect(rankShown(null, 0)).toBe(false);
  });

  it('puts the Islamic studies first whatever the spelling of the subject', () => {
    const order = DEFAULT_SCHOOL_SETTINGS.arabicOrder;
    const subjects = [
      { name: 'الانتاج الكتابي', sortOrder: -7 }, { name: 'الخط', sortOrder: -6 }, { name: 'التوحيد', sortOrder: -4 },
      { name: 'العبادات', sortOrder: -3 }, { name: 'الحديث الشريف', sortOrder: -2 }, { name: 'القران الكريم', sortOrder: 1 }, { name: 'السيرة النبوية', sortOrder: 0 },
    ];
    expect(sortArabic(subjects, s => s.name, order).map(s => s.name))
      .toEqual(['القران الكريم', 'التوحيد', 'الحديث الشريف', 'العبادات', 'السيرة النبوية', 'الانتاج الكتابي', 'الخط']);
    expect(arabicPosition('القُرْآن', order)).toBe(0);
    expect(arabicPosition('العقيدة الإسلامية', order)).toBe(1);
    expect(arabicPosition('الفقه', order)).toBe(3);
    expect(arabicPosition('القراءة', order)).toBe(order.length);
  });

  it('gives the usual French name of every Arabic subject of the school, or the one chosen for it', () => {
    const names = ['الانتاج الكتابي', 'الانتاجالكتابي', 'التوحيد', 'الحديث', 'الحديث الشريف', 'الخط', 'السيرة', 'العبادات', 'العقيدة', 'القراءة', 'القران الكريم', 'القواعد', 'الكفاية', 'المفردات'];
    expect(names.map(name => frenchSubjectName(name))).toEqual(['Production écrite', 'Production écrite', 'Unicité de Dieu (Tawhid)', 'Hadith', 'Hadith', 'Écriture', 'Vie du Prophète (Sira)', 'Adorations (Ibadat)', 'Croyance (Aqida)', 'Lecture', 'Coran', 'Grammaire', 'Compétence', 'Vocabulaire']);
    expect(frenchSubjectName('القران الكريم', ' Saint Coran ')).toBe('Saint Coran');
    expect(frenchSubjectName('Coran')).toBeNull();
    expect(frenchSubjectName('مادة جديدة')).toBeNull();
    expect(DEFAULT_SCHOOL_SETTINGS.arabicShowFrench).toBe(false);
  });
});
