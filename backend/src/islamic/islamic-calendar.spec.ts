import { dailyIndex, hijriDate, islamicEventsBetween, nextPrayer, prayerTimes, ramadanStatus } from './islamic-calendar';
import { memorizationSummary } from './quran-memorization.service';
import { SURAHS, TOTAL_AYAHS } from './quran-surahs';

describe('islamic calendar', () => {
  it('converts a Dakar day to the Umm al-Qura Hijri date, with the local adjustment', () => {
    const date = new Date('2026-12-03T10:00:00Z');
    expect(hijriDate(date)).toMatchObject({ day: 23, month: 6, year: 1448, label: '23 Joumada ath-thania 1448 H' });
    expect(hijriDate(date, -1)).toMatchObject({ day: 22, month: 6 });
    expect(hijriDate(date).labelAr).toBe('٢٣ جمادى الآخرة ١٤٤٨ هـ');
  });

  it('computes Dakar prayer times in order and finds the next prayer', () => {
    const times = prayerTimes('2026-12-03');
    const order = [times.fajr, times.sunrise, times.dhuhr, times.asr, times.maghrib, times.isha].map(time => time.getTime());
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(times.dhuhr.toISOString()).toBe('2026-12-03T13:00:00.000Z');
    expect(nextPrayer(times, new Date('2026-12-03T14:00:00Z'))).toBe('asr');
    expect(nextPrayer(times, new Date('2026-12-03T22:00:00Z'))).toBeNull();
  });

  it('lists the Islamic events of a school year', () => {
    const events = islamicEventsBetween('2026-10-01', '2027-07-31');
    expect(events.find(event => event.key === 'RAMADAN')?.date).toBe('2027-02-08');
    expect(events.find(event => event.key === 'FITR')).toMatchObject({ date: '2027-03-09', holiday: true });
    expect(events.find(event => event.key === 'ADHA')?.date).toBe('2027-05-16');
    expect(islamicEventsBetween('2026-10-01', '2027-07-31', -1).find(event => event.key === 'FITR')?.date).toBe('2027-03-10');
  });

  it('reports Ramadan in progress or coming soon', () => {
    expect(ramadanStatus(new Date('2027-02-20T10:00:00Z'))).toMatchObject({ active: true, day: 13 });
    expect(ramadanStatus(new Date('2027-01-29T10:00:00Z'))).toMatchObject({ active: false, daysUntil: 10 });
    expect(ramadanStatus(new Date('2026-12-03T10:00:00Z')).daysUntil).toBeNull();
  });

  it('gives a stable daily index in range', () => {
    expect(dailyIndex('2026-12-03', 42)).toBe(dailyIndex('2026-12-03', 42));
    expect(dailyIndex('2026-12-03', 42)).not.toBe(dailyIndex('2026-12-04', 42));
    for (const day of ['1970-01-01', '2026-12-03', '2040-06-30']) expect(dailyIndex(day, 6236)).toBeLessThan(6236);
  });
});

describe('quran memorization summary', () => {
  it('has the 114 surahs and 6236 verses', () => {
    expect(SURAHS).toHaveLength(114);
    expect(TOTAL_AYAHS).toBe(6236);
  });

  it('counts memorized surahs, verses and Juz Amma', () => {
    const summary = memorizationSummary([
      { surah: 1, status: 'MEMORIZED', recitedAt: new Date('2026-11-01') },
      { surah: 114, status: 'MEMORIZED', recitedAt: new Date('2026-11-20') },
      { surah: 113, status: 'REVIEW' },
      { surah: 112, status: 'LEARNING' },
    ]);
    expect(summary).toEqual({ memorized: 2, learning: 1, review: 1, ayahsMemorized: 13, juzAmma: 1, juzAmmaTotal: 37, lastRecitedAt: '2026-11-20T00:00:00.000Z' });
  });
});
