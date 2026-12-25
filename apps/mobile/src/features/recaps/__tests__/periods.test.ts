import {
  buildTreatmentContext,
  DEFAULT_MONEY_POLICIES,
  summarizeSpending,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { BARS, comparedWith, periodAt, periodLabel, spendingBars } from '../periods';

const today = '2026-11-05';

describe('recap periods', () => {
  it('steps back by whole weeks and months, and stops this month at today', () => {
    expect(periodAt('weekly', 0, today)).toEqual({
      kind: 'weekly',
      start: '2026-10-30',
      end: '2026-11-05',
    });
    expect(periodAt('weekly', 2, today)).toEqual({
      kind: 'weekly',
      start: '2026-10-16',
      end: '2026-10-22',
    });
    expect(periodAt('monthly', 0, today)).toEqual({
      kind: 'monthly',
      start: '2026-11-01',
      end: '2026-11-05',
    });
    expect(periodAt('monthly', 11, today)).toEqual({
      kind: 'monthly',
      start: '2025-12-01',
      end: '2025-12-31',
    });
  });

  it('names a week by its days and a month by its name', () => {
    expect(periodLabel(periodAt('weekly', 0, today), today)).toBe('Oct 30 to Nov 5');
    expect(periodLabel(periodAt('monthly', 11, today), today)).toBe('December 2025');
  });

  it('says what the totals are compared with', () => {
    expect(comparedWith(periodAt('weekly', 0, today))).toBe('the week before');
    expect(comparedWith(periodAt('monthly', 0, today))).toBe('the same days last month');
    expect(comparedWith(periodAt('monthly', 1, today))).toBe('the month before');
    expect(comparedWith(periodAt('monthly', 0, '2026-11-30'))).toBe('the month before');
  });
});

describe('the bars of a recap', () => {
  const data = createSampleData();
  const ctx = buildTreatmentContext(DEFAULT_MONEY_POLICIES, data.categories, data.transferLinks);
  const bars = (kind: 'weekly' | 'monthly', back: number) =>
    spendingBars(data, ctx, { kind, back, today, currency: 'USD' });

  it('gives each month what the reports say it cost, oldest first', () => {
    const months = bars('monthly', 0);
    expect(months).toHaveLength(BARS);
    expect(months.map((b) => b.back)).toEqual([5, 4, 3, 2, 1, 0]);
    expect(months.map((b) => b.label)).toEqual(['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']);
    const october = summarizeSpending(data.transactions, ctx, {
      from: '2026-10-01',
      to: '2026-10-31',
      currency: 'USD',
      rates: data.fxRates,
    });
    expect(october.spending).toBeGreaterThan(0);
    expect(months[4]!.value).toBe(october.spending);
  });

  it('keeps the same bars while stepping back through one page of them', () => {
    expect(bars('weekly', 3)).toEqual(bars('weekly', 0));
    expect(bars('weekly', 5)).toEqual(bars('weekly', 0));
    // The seventh week back starts the next page.
    expect(bars('weekly', 6).map((b) => b.back)).toEqual([11, 10, 9, 8, 7, 6]);
  });
});
