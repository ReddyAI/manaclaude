import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { renderScreen } from '../../planning/__tests__/helpers';
import {
  addDays,
  DEFAULT_SETTINGS,
  resultsFromActivities,
  summarizePosition,
  summarizeRealized,
  todayLocal,
  type FinanceDataset,
  type InvestmentActivity,
  type LocalDate,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { activityText, kindOf } from '../activityText';
import { price } from '../assetClass';
import { InvestmentActivityScreen } from '../InvestmentActivityScreen';
import { InvestmentsScreen } from '../InvestmentsScreen';
import { NetWorthScreen } from '../NetWorthScreen';
import { PositionScreen } from '../PositionScreen';
import { dayWords } from '../useInvested';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: jest.fn(() => ({})),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));

type Shown = ReturnType<typeof screen.getByTestId>;
/** Everything written inside an element, in order. */
const textOf = (el: Shown): string =>
  el.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');

const today = todayLocal();
const text = (id: string) => textOf(screen.getByTestId(id));
/** The page of one position. */
async function openPosition(id: string) {
  jest.mocked(useLocalSearchParams).mockReturnValue({ id });
  await renderScreen(<PositionScreen />);
}

describe('Investments', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await act(() => {
      setFinance(createSampleData());
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('shows totals, positions, realized gains and the benchmark', async () => {
    await renderScreen(<InvestmentsScreen />);
    expect(screen.getByTestId('invest-total')).toBeTruthy();
    expect(screen.getByTestId('holding-hold_brokerage_vti')).toBeTruthy();
    expect(screen.getByTestId('realized-total')).toBeTruthy();
    expect(screen.getByTestId('bench-portfolio')).toBeTruthy();
    expect(screen.getByTestId('bench-chart')).toBeTruthy();
    expect(screen.getByTestId('dividends-2026')).toBeTruthy();
  });

  it('opens a position, with its trades one tap further', async () => {
    await renderScreen(<InvestmentsScreen />);
    await fireEvent.press(screen.getByTestId('holding-hold_brokerage_vti'));
    expect(goTo).toHaveBeenLastCalledWith('/networth/investments/hold_brokerage_vti');
    expect(screen.getAllByTestId(/^activity-/)).toHaveLength(5);
    await fireEvent.press(screen.getByTestId('invest-activity-all'));
    expect(goTo).toHaveBeenLastCalledWith('/networth/investments/activity');
  });

  /** Holdings as a wallet or an exchange sends them: the balance, and nothing on what it cost. */
  const withoutCost = (ids: readonly string[]) => {
    const data = createSampleData();
    return {
      ...data,
      holdings: data.holdings.map((h) => (ids.includes(h.id) ? { ...h, costBasis: null } : h)),
      taxLots: data.taxLots.filter((l) => !ids.includes(l.holdingId)),
    };
  };

  it('leaves a position whose cost is not known out of the gain, and says so', async () => {
    const dollars = () =>
      Number(textOf(screen.getByTestId('invest-unrealized')).replace(/[^\d]/g, ''));
    const data = createSampleData();
    const vti = data.holdings.find((h) => h.id === 'hold_brokerage_vti')!;
    const itsGain = summarizePosition(vti, data.taxLots, todayLocal()).unrealized / 100;
    expect(itsGain).toBeGreaterThan(100);

    await renderScreen(<InvestmentsScreen />);
    const before = dollars();
    expect(screen.queryByTestId('invest-cost-unknown')).toBeNull();
    await act(() => setFinance(withoutCost([vti.id])));
    // Shown in whole dollars, so the two may round a dollar apart.
    expect(Math.abs(before - dollars() - itsGain)).toBeLessThanOrEqual(1);
    expect(screen.getByTestId('invest-cost-unknown').props.children).toBe(
      "The gain leaves out VTI: its cost isn't known.",
    );
    await screen.unmount();
    await openPosition(vti.id);
    expect(screen.getByTestId('position-cost-unknown')).toBeTruthy();
    expect(screen.queryByTestId('position-cost')).toBeNull();
  });

  it('shows no gain at all when no position says what it cost', async () => {
    await act(() => setFinance(withoutCost(createSampleData().holdings.map((h) => h.id))));
    await renderScreen(<InvestmentsScreen />);
    expect(screen.getByTestId('invest-total')).toBeTruthy();
    expect(screen.queryByTestId('invest-unrealized')).toBeNull();
  });

  it('sample realized gains match the FIFO sell of VTI', () => {
    const { realized } = resultsFromActivities(getFinance().activities);
    const vti = realized.filter((r) => r.securityId === 'sec_vti');
    // 12 sold on 2026-03-20: 12 of the 20 shares bought 2023-03-15 at 200.12.
    expect(vti).toHaveLength(1);
    expect(vti[0]).toMatchObject({ acquiredOn: '2023-03-15', quantity: '12', term: 'long' });
    expect(summarizeRealized(vti).gain).toBe(366_120 - Math.round((400_240 * 12) / 20));
  });

  it('shows the same screen in INR', async () => {
    await act(() => updateSettings({ displayCurrencyMode: 'INR' }));
    await renderScreen(<InvestmentsScreen />);
    expect(screen.getAllByText(/₹/).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/^\$/).length).toBe(0);
  });
});

describe('the last trading day', () => {
  /** Two US funds and what they closed at the day before, a Wednesday; today is a Thursday. */
  const twoFunds = (before: Record<string, string>, asOf: string): FinanceDataset => {
    const data = createSampleData();
    const holding = (id: string) => data.holdings.find((h) => h.id === id)!;
    const held = [
      { ...holding('hold_brokerage_vti'), quantity: '10', price: '110', marketValue: 110_000 },
      { ...holding('hold_brokerage_aapl'), quantity: '10', price: '90', marketValue: 90_000 },
    ].map((h) => ({ ...h, priceAsOf: asOf }));
    return {
      ...data,
      holdings: held,
      taxLots: [],
      activities: [],
      prices: Object.entries(before).map(([securityId, close]) => ({
        securityId,
        date: '2026-11-04',
        close,
        currency: 'USD' as const,
        source: 'sample' as const,
      })),
    };
  };
  const both = { sec_vti: '100', sec_aapl: '100' };
  beforeEach(async () => {
    jest.clearAllMocks();
    await act(() => updateSettings({ ...DEFAULT_SETTINGS }));
  });

  it('is in the total with its percent, and the movers say who did it', async () => {
    expect(today).toBe('2026-11-05');
    // Up $100 and down $100: the total stands still, the two are a tenth apart.
    await act(() => setFinance(twoFunds(both, '2026-11-05T17:00:00.000Z')));
    await renderScreen(<InvestmentsScreen />);
    expect(text('invest-day')).toBe('$0');
    expect(text('invest-day-when')).toBe('+0.00% today');
    const movers = within(screen.getByTestId('invest-movers'));
    expect(movers.getAllByTestId(/^mover-/).map((m) => m.props.testID)).toEqual([
      'mover-sec_vti',
      'mover-sec_aapl',
    ]);
    expect(movers.getByText('+10.00%')).toBeTruthy();
    expect(movers.getByText('\u221210.00%')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('mover-sec_vti'));
    expect(goTo).toHaveBeenLastCalledWith('/networth/investments/hold_brokerage_vti');
  });

  it('counts only what has a close to compare with', async () => {
    await act(() => setFinance(twoFunds({ sec_vti: '100' }, '2026-11-05T17:00:00.000Z')));
    await renderScreen(<InvestmentsScreen />);
    expect(text('invest-day')).toBe('+$100');
    expect(text('invest-day-when')).toBe('+10.00% today');
  });

  it('says nothing without a close', async () => {
    await act(() => setFinance(twoFunds({}, '2026-11-05T17:00:00.000Z')));
    await renderScreen(<InvestmentsScreen />);
    expect(screen.queryByTestId('invest-day')).toBeNull();
    expect(screen.queryByTestId('invest-movers')).toBeNull();
    // No line to compare with either.
    expect(screen.queryByTestId('bench-portfolio')).toBeNull();
  });

  it('is named the way you would say it', () => {
    const on = (day: LocalDate) => dayWords(day, '2026-11-08');
    expect(['2026-11-09', '2026-11-08', '2026-11-07', '2026-11-06', '2026-10-30'].map(on)).toEqual([
      'today',
      'today',
      'yesterday',
      'on Friday',
      'on Oct 30',
    ]);
  });
});

describe('the page of a position', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await act(() => {
      setFinance(createSampleData());
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('has its cost, its gain, every lot and every trade', async () => {
    const lots = getFinance().taxLots.filter((l) => l.holdingId === 'hold_brokerage_vti');
    expect(lots.length).toBeGreaterThan(1);
    await openPosition('hold_brokerage_vti');
    for (const id of ['position-value', 'position-cost', 'position-unrealized', 'position-chart'])
      expect(screen.getByTestId(id)).toBeTruthy();
    for (const lot of lots.slice(0, 5)) expect(screen.getByTestId(`lot-${lot.id}`)).toBeTruthy();
    expect(screen.getAllByText('Long term').length).toBeGreaterThan(0);
    expect(screen.getByText(/derived from buys and sells, first in first out/)).toBeTruthy();
    // 12 were sold in March, and dividends came in.
    expect(screen.getByTestId('position-realized')).toBeTruthy();
    expect(screen.getByTestId('position-dividends')).toBeTruthy();
    expect(screen.getByTestId('position-total')).toBeTruthy();
    const trades = getFinance().activities.filter(
      (a) => a.accountId === 'acc_brokerage' && a.securityId === 'sec_vti',
    );
    expect(screen.getAllByTestId(/^activity-/)).toHaveLength(5);
    await fireEvent.press(screen.getByTestId('position-all-trades'));
    expect(screen.getAllByTestId(/^activity-/)).toHaveLength(trades.length);
  });

  it('labels broker lots as coming from the broker', async () => {
    await openPosition('hold_401k_lcidx');
    expect(screen.getByText('Lots from the broker.')).toBeTruthy();
  });

  it('follows the price over the time you pick', async () => {
    await openPosition('hold_brokerage_vti');
    expect(screen.getByText(/ in a year$/)).toBeTruthy();
    await fireEvent.press(screen.getByText('2W'));
    expect(screen.getByText(/ in two weeks$/)).toBeTruthy();
  });

  it('names the other account that holds it too', async () => {
    const data = createSampleData();
    const vti = data.holdings.find((h) => h.id === 'hold_brokerage_vti')!;
    await act(() =>
      setFinance({
        ...data,
        holdings: [...data.holdings, { ...vti, id: 'hold_other', accountId: 'acc_401k' }],
      }),
    );
    await openPosition('hold_brokerage_vti');
    await fireEvent.press(screen.getByTestId('also-hold_other'));
    expect(goTo).toHaveBeenLastCalledWith('/networth/investments/hold_other');
  });

  it('says so when it is no longer held', async () => {
    await openPosition('hold_gone');
    expect(screen.getByTestId('position-missing')).toBeTruthy();
  });
});

describe('trades and dividends', () => {
  const base = createSampleData().activities.find((a) => a.type === 'buy')!;
  const did = (patch: Partial<InvestmentActivity>): InvestmentActivity => ({
    ...base,
    fees: 0,
    splitRatio: null,
    ...patch,
  });
  const words = (patch: Partial<InvestmentActivity>, symbol = 'VTI') => {
    const { title, detail } = activityText(did(patch), symbol);
    return detail === null ? title : `${title}, ${detail}`;
  };

  it('are said in plain words', () => {
    expect(words({ type: 'buy', quantity: '12', price: '305.1' })).toBe(
      'Bought VTI, 12 at $305.10',
    );
    expect(words({ type: 'sell', quantity: '1.5', price: null })).toBe('Sold VTI, 1.5');
    expect(words({ type: 'dividend', quantity: null })).toBe('Dividend from VTI');
    expect(words({ type: 'split', splitRatio: '10' })).toBe('VTI split, 10 for 1');
    expect(words({ type: 'split', splitRatio: '0.1' })).toBe('VTI split, 1 for 10');
    expect(activityText(did({ type: 'contribution', quantity: null })).title).toBe('Money added');
    expect(kindOf('reinvest')).toBe('buys');
    expect(kindOf('interest')).toBe('income');
    expect(kindOf('fee')).toBe('other');
    expect([price(305.123, 'USD'), price(0.00001234, 'USD')]).toEqual(['$305.12', '$0.00001234']);
  });

  it('are listed month by month, one kind at a time with what it comes to', async () => {
    const days: LocalDate[] = [today, addDays(today, -1), addDays(today, -40)];
    const list = [
      did({ id: 'a1', type: 'buy', date: days[0], amount: -10_000 }),
      did({ id: 'a2', type: 'dividend', date: days[1], amount: 1_250, quantity: null }),
      did({ id: 'a3', type: 'dividend', date: days[2], amount: 1_100, quantity: null }),
      did({ id: 'a4', type: 'dividend', date: days[1], amount: 750, securityId: 'sec_gone' }),
    ];
    await act(() => setFinance({ ...createSampleData(), activities: list }));
    await renderScreen(<InvestmentActivityScreen />);
    expect(screen.getAllByTestId(/^activity-a/)).toHaveLength(4);
    expect(screen.getByText('November 2026')).toBeTruthy();
    // Buys and dividends together add up to nothing.
    expect(screen.queryByText('$20.00')).toBeNull();
    await fireEvent.press(screen.getByText('Dividends'));
    expect(screen.queryByTestId('activity-a1')).toBeNull();
    expect(screen.getByText('$20.00')).toBeTruthy();
    // Only what is still held has a page to open.
    await fireEvent.press(screen.getByTestId('activity-a2'));
    expect(goTo).toHaveBeenLastCalledWith('/networth/investments/hold_brokerage_vti');
  });

  it('say where they come from when there are none', async () => {
    await act(() => setFinance({ ...createSampleData(), activities: [] }));
    await renderScreen(<InvestmentActivityScreen />);
    expect(screen.getByTestId('activity-empty')).toBeTruthy();
  });
});

describe('Net worth over time', () => {
  /** What was owned and owed a year ago, half a year ago and a week ago. */
  const past: [number, number, number][] = [
    [360, 1_000_000, 90_000],
    [170, 2_000_000, 60_000],
    [7, 3_000_000, 50_000],
  ];
  beforeEach(async () => {
    const data = createSampleData();
    const only = data.accounts.filter((a) => ['acc_savings', 'acc_card_travel'].includes(a.id));
    await act(() => {
      setFinance({
        ...data,
        accounts: only.map((a) => ({ ...a, balance: a.id === 'acc_savings' ? 3_100_000 : 40_000 })),
        balanceHistory: past.flatMap(([ago, own, owe]) =>
          [['acc_savings', own] as const, ['acc_card_travel', owe] as const].map(
            ([accountId, balance]) => ({
              ...data.balanceHistory[0]!,
              accountId,
              balance,
              currency: 'USD' as const,
              date: addDays(today, -ago),
            }),
          ),
        ),
      });
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('shows what you own and owe over the same time as the chart', async () => {
    await renderScreen(<NetWorthScreen />);
    expect(text('networth-own-change')).toBe('+$21,000');
    // Owing less is good news.
    expect(text('networth-owe-change')).toBe('\u2212$500');
    expect(screen.getAllByText('in a year')).toHaveLength(3);
    await fireEvent.press(screen.getByText('6M'));
    expect(text('networth-own-change')).toBe('+$11,000');
    await fireEvent.press(screen.getByText('All'));
    expect(text('networth-own-change')).toBe('+$21,000');
    expect(screen.getAllByText(/^since /)).toHaveLength(3);
  });

  it('keeps the ranges in reach when one has no history yet', async () => {
    await renderScreen(<NetWorthScreen />);
    await fireEvent.press(screen.getByText('1M'));
    // One day alone draws no line.
    expect(screen.queryByTestId('networth-own-change')).toBeNull();
    expect(screen.getByText('1Y')).toBeTruthy();
    await fireEvent.press(screen.getByText('1Y'));
    expect(screen.getByTestId('networth-chart')).toBeTruthy();
  });
});

describe('Net worth links', () => {
  it('links to investments and to what you owe, and leaves planning to its own row', async () => {
    await act(() => setFinance(createSampleData()));
    await renderScreen(<NetWorthScreen />);
    expect(screen.getByLabelText('Open investments')).toBeTruthy();
    expect(screen.queryByText('Retirement and goals')).toBeNull();
    await fireEvent.press(screen.getByTestId('open-debts'));
    expect(goTo).toHaveBeenLastCalledWith('/networth/debts');
  });
});
