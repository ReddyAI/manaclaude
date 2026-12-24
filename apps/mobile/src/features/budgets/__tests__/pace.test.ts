import type { SpendingSummary } from '@manaclaude/shared';
import { spendingPace } from '../pace';

/** Day 10 of a 30-day month with $3,000 budgeted: an even share is $1,000. */
const pace = (spent: number, options: { lastMonth?: number; budgeted?: number } = {}) => {
  const { lastMonth = 0, budgeted = 300_000 } = options;
  return spendingPace(
    {
      summary: { spending: spent } as SpendingSummary,
      dayOfMonth: 10,
      daysInMonth: 30,
      lastMonthToDate: lastMonth,
    },
    { totalBudgeted: budgeted, totalSpent: spent },
  );
};

describe('spendingPace', () => {
  it('is under up to a tenth above the even share, and ahead past it', () => {
    expect(pace(100_000)).toBe('under');
    expect(pace(110_000)).toBe('under');
    expect(pace(110_001)).toBe('ahead');
  });

  it('does not call rent on the 1st ahead when last month did the same', () => {
    expect(pace(240_000)).toBe('ahead');
    expect(pace(240_000, { lastMonth: 235_000 })).toBe('under');
  });

  it('is over once the whole budget is spent, whatever last month did', () => {
    expect(pace(300_000, { lastMonth: 500_000 })).toBe('under');
    expect(pace(300_001, { lastMonth: 500_000 })).toBe('over');
  });

  it('goes by last month alone with no budget, and has no opinion with neither', () => {
    expect(pace(50_000, { budgeted: 0, lastMonth: 60_000 })).toBe('under');
    expect(pace(80_000, { budgeted: 0, lastMonth: 60_000 })).toBe('ahead');
    expect(pace(80_000, { budgeted: 0 })).toBe('under');
  });
});
