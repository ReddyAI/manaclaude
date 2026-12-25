import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { DEFAULT_SETTINGS, type FinanceDataset, type Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { buildLookups } from '../../../data/selectors';
import { updateSettings } from '../../../data/settingsStore';
import { setFinance } from '../../../data/store';
import { goReplace, goTo } from '../../../navigation/navigate';
import { renderScreen } from '../../planning/__tests__/helpers';
import { txn } from '../../reports/__tests__/txn';
import { reviewYears, yearLines, yearReview } from '../year';
import { monthsBack } from '../periods';
import { RecapScreen } from '../RecapScreen';
import { YearScreen } from '../YearScreen';

jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));

const TODAY = '2026-11-05';
const dataWith = (transactions: Transaction[]): FinanceDataset => ({
  ...createSampleData(),
  transactions,
  transferLinks: [],
  balanceHistory: [],
});
const review = (data: FinanceDataset, year = '2026') =>
  yearReview(data, buildLookups(data), { year, currency: 'USD', today: TODAY });
const buy = (date: string, amount: number, name: string, categoryId = 'cat_groceries') =>
  txn({ date, amount: -amount, name, categoryId });

/** Two years of invented purchases: rent-free, so the numbers are easy to follow. */
const twoYears = dataWith([
  buy('2025-01-04', 1_000, 'Corner Shop'),
  buy('2025-03-10', 20_000, 'Corner Shop'),
  // After the fifth of November: not in a comparison with this year so far.
  buy('2025-11-20', 90_000, 'Big Store', 'cat_shopping'),
  txn({ date: '2026-01-02', amount: 500_000, name: 'Pay', categoryId: 'cat_paycheck' }),
  buy('2026-01-05', 10_000, 'Corner Shop'),
  buy('2026-02-05', 30_000, 'Corner Shop'),
  buy('2026-02-05', 5_000, 'Corner Shop'),
  buy('2026-03-07', 12_000, 'Corner Shop'),
  buy('2026-03-08', 12_500, 'Corner Shop'),
  buy('2026-11-01', 60_000, 'Big Store', 'cat_shopping'),
]);

describe('a year in numbers', () => {
  it('goes back to the first year with anything in it', () => {
    expect(reviewYears(twoYears, TODAY)).toEqual(['2026', '2025']);
    expect(reviewYears({ transactions: [] }, TODAY)).toEqual(['2026']);
  });

  it('compares the year so far with the same days of the year before', () => {
    const r = review(twoYears);
    expect(r).toMatchObject({
      from: '2026-01-01',
      to: TODAY,
      running: true,
      spending: 129_500,
      income: 500_000,
      previousSpending: 21_000,
      purchases: 6,
      spendingDays: 5,
      days: 309,
    });
    expect(r.categories).toEqual([
      { categoryId: 'cat_groceries', amount: 69_500, previous: 21_000 },
      { categoryId: 'cat_shopping', amount: 60_000, previous: 0 },
    ]);
    expect(r.shops.map((s) => [s.name, s.amount, s.count, s.previous])).toEqual([
      ['Corner Shop', 69_500, 5, 21_000],
      ['Big Store', 60_000, 1, 0],
    ]);
    expect(r.months.map((m) => m.spending)).toEqual([
      10_000, 35_000, 24_500, 0, 0, 0, 0, 0, 0, 0, 60_000, 0,
    ]);
  });

  it('takes a year that is over whole, and compares with nothing before the history', () => {
    const r = review(twoYears, '2025');
    expect(r).toMatchObject({
      to: '2025-12-31',
      running: false,
      spending: 111_000,
      previousSpending: null,
    });
    expect(r.categories.every((c) => c.previous === null)).toBe(true);
  });

  it('says what stood out, and never calls the month still running the cheapest', () => {
    expect(yearLines(review(twoYears), TODAY)).toEqual([
      'February cost the most, at $350. January cost the least, at $100.',
      'You kept $3,705, 74% of what came in.',
      'You paid Corner Shop 5 times, more than anyone else.',
      'The biggest purchase was $600 at Big Store on Nov 1.',
      'Nothing was bought on 304 of 309 days.',
    ]);
  });

  it('counts from the day the history starts, and leaves its first month out of the cheapest', () => {
    const r = review(
      dataWith([
        buy('2026-05-28', 900, 'Corner Shop'),
        buy('2026-06-10', 20_000, 'Corner Shop'),
        buy('2026-07-10', 30_000, 'Corner Shop'),
        buy('2026-08-10', 40_000, 'Corner Shop'),
      ]),
    );
    expect(r.days).toBe(162);
    expect(yearLines(r, TODAY)[0]).toBe(
      'August cost the most, at $400. June cost the least, at $200.',
    );
  });

  it('lists the biggest purchase of each shop, without the bills', () => {
    const rent = { ...buy('2026-10-01', 235_000, 'Demo Flats', 'cat_rent'), recurringId: 'rec_x' };
    const r = review(dataWith([rent, ...twoYears.transactions]));
    expect(r.biggest.map((b) => [b.txn.name, b.amount])).toEqual([
      ['Big Store', 60_000],
      ['Corner Shop', 30_000],
    ]);
    expect(r.shops[0]!.name).toBe('Demo Flats');
  });

  it('has nothing to say about an empty year', () => {
    expect(yearLines(review(dataWith([])), TODAY)).toEqual([]);
  });

  it('counts months back from a month in an address, and ignores anything else', () => {
    expect(monthsBack('2026-11', TODAY)).toBe(0);
    expect(monthsBack('2025-12', TODAY)).toBe(11);
    expect(monthsBack('2027-01', TODAY)).toBe(0);
    expect(monthsBack('soon', TODAY)).toBe(0);
  });
});

describe('Year in review', () => {
  beforeEach(async () => {
    (goTo as jest.Mock).mockClear();
    (goReplace as jest.Mock).mockClear();
    await act(() => {
      setFinance(createSampleData());
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('shows the year so far from the sample transactions', async () => {
    await renderScreen(<YearScreen />);
    expect(screen.getByText('Spent so far in 2026')).toBeTruthy();
    expect(screen.getByTestId('year-lines')).toBeTruthy();
    expect(screen.getByTestId('year-categories')).toBeTruthy();
    expect(screen.getByTestId('year-shops')).toBeTruthy();
    expect(screen.getByTestId('year-biggest')).toBeTruthy();
    // The sample starts this year, so there is no year before to compare with.
    expect(screen.queryByTestId('year-diff')).toBeNull();
    expect(screen.getByLabelText('Previous year').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('steps back a year', async () => {
    await act(() => setFinance(twoYears));
    await renderScreen(<YearScreen />);
    expect(screen.getByTestId('year-diff').props.children).toBe(
      '$1,085 more than the same days of 2025',
    );
    await fireEvent.press(screen.getByLabelText('Previous year'));
    expect(screen.getByText('Spent in 2025')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Next year'));
    expect(screen.getByText('Spent so far in 2026')).toBeTruthy();
  });

  it('opens a month from its bar, but not one still to come', async () => {
    await renderScreen(<YearScreen />);
    await fireEvent.press(screen.getByTestId('year-bars-11'));
    expect(goTo).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('year-bars-9'));
    expect(goTo).toHaveBeenCalledWith('/recaps/month?month=2026-10');
  });

  it('opens a category, a shop and a purchase', async () => {
    await renderScreen(<YearScreen />);
    const first = (id: string, row: RegExp) =>
      within(screen.getByTestId(id)).getAllByTestId(row)[0]!;
    await fireEvent.press(first('year-categories', /^year-category-/));
    expect((goTo as jest.Mock).mock.calls[0][0]).toMatch(
      /^\/reports\/category\?id=[^&]+&side=spending&from=2026-01-01&to=2026-11-05$/,
    );
    await fireEvent.press(first('year-shops', /^year-shop-/));
    expect((goTo as jest.Mock).mock.calls[1][0]).toMatch(/^\/transactions\/list\?.*only=spending/);
    await fireEvent.press(first('year-biggest', /^year-purchase-/));
    expect(screen.getByTestId('transaction-detail')).toBeTruthy();
  });

  it('switches to the week and the month', async () => {
    await renderScreen(<YearScreen />);
    await fireEvent.press(screen.getByRole('radio', { name: 'Month' }));
    expect(goReplace).toHaveBeenLastCalledWith('/recaps/month');
    await fireEvent.press(screen.getByRole('radio', { name: 'Week' }));
    expect(goReplace).toHaveBeenLastCalledWith('/recaps/weekly');
  });

  it('says so when a year has nothing in it', async () => {
    await act(() => setFinance(dataWith([])));
    await renderScreen(<YearScreen />);
    expect(screen.getByTestId('year-empty')).toBeTruthy();
    expect(screen.queryByTestId('year-lines')).toBeNull();
  });
});

describe('a month opened from the year', () => {
  beforeEach(async () => {
    (goTo as jest.Mock).mockClear();
    await act(() => {
      setFinance(createSampleData());
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('opens on that month, and its categories and purchases open too', async () => {
    await renderScreen(<RecapScreen kind="monthly" month="2026-09" />);
    expect(screen.getByTestId('recap-period').props.children).toBe('September 2026');
    await fireEvent.press(screen.getAllByLabelText(/, open$/)[0]!);
    expect((goTo as jest.Mock).mock.calls[0][0]).toMatch(
      /^\/reports\/category\?id=[^&]+&side=spending&month=2026-09$/,
    );
  });
});
