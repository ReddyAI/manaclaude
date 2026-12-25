import { describe, expect, it } from 'vitest';
import { addDays, formatComingDate, formatFullDate, formatShortDate, monthWeeks } from '../src';

describe('formatComingDate', () => {
  const today = '2026-12-24';

  it('leaves the year off a date soon after New Year', () => {
    expect(formatComingDate('2026-12-30', today)).toBe('Dec 30');
    expect(formatComingDate('2027-01-09', today)).toBe('Jan 9');
    // The past-date form adds it, because it only compares the years.
    expect(formatShortDate('2027-01-09', today)).toBe('Jan 9, 2027');
  });

  it('adds the year once the date is more than half a year off', () => {
    expect(formatComingDate(addDays(today, 180), today)).toBe('Jun 22');
    expect(formatComingDate(addDays(today, 181), today)).toBe('Jun 23, 2027');
    expect(formatComingDate('2028-01-09', today)).toBe('Jan 9, 2028');
  });

  it('needs no year late in the same year', () => {
    expect(formatComingDate('2026-12-20', '2026-01-05')).toBe('Dec 20');
  });
});

describe('formatFullDate', () => {
  it('says the weekday and the year', () => {
    expect(formatFullDate('2026-12-23')).toBe('Wed, Dec 23, 2026');
    expect(formatFullDate('2028-02-29')).toBe('Tue, Feb 29, 2028');
  });
});

describe('monthWeeks', () => {
  it('starts weeks on Sunday and leaves the days around the month empty', () => {
    // December 2026 starts on a Tuesday and ends on a Thursday.
    const weeks = monthWeeks('2026-12');
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([
      null,
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(weeks[4]).toEqual([
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      null,
      null,
    ]);
  });

  it('holds every day once, in as many weeks as the month needs', () => {
    for (const [month, days, rows] of [
      ['2026-02', 28, 4], // Starts on a Sunday, so it fills four weeks exactly.
      ['2028-02', 29, 5],
      ['2026-08', 31, 6],
    ] as const) {
      const weeks = monthWeeks(month);
      expect(weeks).toHaveLength(rows);
      expect(weeks.flat().filter(Boolean)).toHaveLength(days);
      expect(weeks.every((w) => w.length === 7)).toBe(true);
    }
  });
});
