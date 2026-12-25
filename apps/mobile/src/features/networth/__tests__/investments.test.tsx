import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderScreen } from '../../planning/__tests__/helpers';
import {
  DEFAULT_SETTINGS,
  resultsFromActivities,
  summarizePosition,
  summarizeRealized,
  todayLocal,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { InvestmentsScreen } from '../InvestmentsScreen';
import { NetWorthScreen } from '../NetWorthScreen';

type Shown = ReturnType<typeof screen.getByTestId>;
/** Everything written inside an element, in order. */
const textOf = (el: Shown): string =>
  el.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');

describe('Investments', () => {
  beforeEach(async () => {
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

  it('opens the per-lot table with term and cost basis', async () => {
    await renderScreen(<InvestmentsScreen />);
    await fireEvent.press(screen.getByTestId('holding-hold_brokerage_vti'));
    const lots = getFinance().taxLots.filter((l) => l.holdingId === 'hold_brokerage_vti');
    expect(lots.length).toBeGreaterThan(1);
    for (const lot of lots) expect(screen.getByTestId(`lot-${lot.id}`)).toBeTruthy();
    expect(screen.getByTestId('position-cost')).toBeTruthy();
    expect(screen.getAllByText('long').length).toBeGreaterThan(0);
    expect(screen.getByText(/derived from buys and sells, first in first out/)).toBeTruthy();
  });

  it('labels broker lots as coming from the broker', async () => {
    await renderScreen(<InvestmentsScreen />);
    await fireEvent.press(screen.getByTestId('holding-hold_401k_lcidx'));
    expect(screen.getByText('Lots from the broker.')).toBeTruthy();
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
    await fireEvent.press(screen.getByTestId(`holding-${vti.id}`));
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

describe('Net worth links', () => {
  it('links to investments and planning', async () => {
    await act(() => setFinance(createSampleData()));
    await renderScreen(<NetWorthScreen />);
    expect(screen.getByLabelText('Open investments')).toBeTruthy();
    expect(screen.getByLabelText('Open retirement and goals')).toBeTruthy();
  });
});
