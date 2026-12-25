import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { goTo } from '../../../navigation/navigate';
import { CashFlowScreen } from '../CashFlowScreen';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
}));
jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

const phoneWidth = 360;
const layout = { nativeEvent: { layout: { width: phoneWidth, height: phoneWidth, x: 0, y: 0 } } };
const opened = () => (goTo as jest.Mock).mock.calls.at(-1)?.[0] as string;
const query = () => new URLSearchParams(opened().split('?')[1]);

describe('Cash flow report', () => {
  beforeEach(async () => {
    (goTo as jest.Mock).mockClear();
    await act(() => {
      setFinance(createSampleData());
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('shows the totals, the flow chart and the breakdown for the sample data', async () => {
    await renderScreen(<CashFlowScreen />);
    expect(screen.getByTestId('screen-cash-flow')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('period-last_3_months'));
    expect(screen.getByTestId('cash-flow-income')).toBeTruthy();
    expect(screen.getByTestId('cash-flow-rate').props.children).toMatch(/%$/);
    await fireEvent(screen.getByTestId('cash-flow-chart'), 'layout', layout);
    expect(screen.getByLabelText(/^Cash flow chart\. Income/)).toBeTruthy();
    expect(screen.getAllByText('Paycheck').length).toBeGreaterThan(0);
    // The number on top and the box in the chart.
    expect(screen.getAllByText('Saved')).toHaveLength(2);
    expect(screen.getByTestId('cash-flow-chart-band:in:cat_paycheck')).toBeTruthy();
    expect(screen.getByTestId('cash-flow-months')).toBeTruthy();
    expect(screen.getByTestId('group-grp_housing')).toBeTruthy();
  });

  it('switches the breakdown to income and opens a category', async () => {
    await renderScreen(<CashFlowScreen />);
    await fireEvent.press(screen.getByTestId('period-last_month'));
    expect(screen.queryByTestId('cash-flow-months')).toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'Income' }));
    await fireEvent.press(screen.getByTestId('category-cat_paycheck'));
    expect(opened()).toBe('/reports/category?id=cat_paycheck&side=income&month=2026-10');
  });

  it('takes the dates along when a longer report opens a category', async () => {
    await renderScreen(<CashFlowScreen />);
    await fireEvent.press(screen.getByTestId('period-last_3_months'));
    await fireEvent.press(screen.getByTestId('category-cat_groceries'));
    expect(opened()).toBe(
      '/reports/category?id=cat_groceries&side=spending&from=2026-09-01&to=2026-11-05',
    );
  });

  it('sorts by shop, and opens the purchases there', async () => {
    await renderScreen(<CashFlowScreen />);
    await fireEvent.press(screen.getByTestId('period-last_month'));
    await fireEvent.press(screen.getByTestId('report-by-shop-chip'));
    expect(screen.queryByTestId('group-grp_housing')).toBeNull();
    const rows = within(screen.getByTestId('report-by-shop')).getAllByTestId(/^part-/);
    expect(rows).toHaveLength(12);
    await fireEvent.press(screen.getByTestId('report-show-all'));
    expect(
      within(screen.getByTestId('report-by-shop')).getAllByTestId(/^part-/).length,
    ).toBeGreaterThan(12);
    // What the biggest one was, against the months before.
    expect(
      within(rows[0]!).getByText(/^\d+(\.\d)?% of spending · (\$[\d,]+ (more|less)|the same)$/),
    ).toBeTruthy();
    await fireEvent.press(rows[0]!);
    expect(opened()).toMatch(/^\/transactions\/list\?/);
    expect(query().get('from')).toBe('2026-10-01');
    expect(query().get('only')).toBe('spending');
    expect(query().get('title')).toBeTruthy();
  });

  it('sorts by account without the transfers in it, and by tag', async () => {
    await renderScreen(<CashFlowScreen />);
    await fireEvent.press(screen.getByTestId('period-last_3_months'));
    await fireEvent.press(screen.getByTestId('report-by-account-chip'));
    await fireEvent.press(
      within(screen.getByTestId('report-by-account')).getAllByTestId(/^part-/)[0]!,
    );
    expect(query().get('only')).toBe('spending');
    await fireEvent.press(screen.getByTestId('report-by-tag-chip'));
    expect(screen.getByTestId('report-by-tag')).toBeTruthy();
    expect(screen.getByText('No tag')).toBeTruthy();
  });

  it('draws the parts as blocks, and a block opens like its row', async () => {
    await renderScreen(<CashFlowScreen />);
    await fireEvent.press(screen.getByTestId('period-last_month'));
    await fireEvent(screen.getByTestId('report-blocks'), 'layout', layout);
    const blocks = screen.getAllByTestId(/^report-blocks-(?!card$)/);
    expect(blocks.length).toBeGreaterThan(2);
    expect(blocks.length).toBeLessThanOrEqual(12);
    expect(blocks[0]!.props.accessibilityLabel).toMatch(/^.+, \$[\d,]+$/);
    await fireEvent.press(screen.getByTestId('report-blocks-cat_rent'));
    expect(opened()).toBe('/reports/category?id=cat_rent&side=spending&month=2026-10');
  });

  it('compares with the month before, and not with a time before the history', async () => {
    await renderScreen(<CashFlowScreen />);
    await fireEvent.press(screen.getByTestId('period-last_month'));
    expect(screen.getByTestId('report-compared').props.children).toBe(
      'More and less are against September 2026',
    );
    const { transactions, ...rest } = getFinance();
    await act(() =>
      setFinance({ ...rest, transactions: transactions.filter((t) => t.date >= '2026-10-10') }),
    );
    expect(screen.queryByTestId('report-compared')).toBeNull();
    expect(screen.queryByText(/ (more|less)$/)).toBeNull();
  });

  it('moves a custom range a month at a time, never past this month', async () => {
    await renderScreen(<CashFlowScreen />);
    await fireEvent.press(screen.getByTestId('period-custom'));
    const before = screen.getByTestId('custom-from').props.children;
    await fireEvent.press(screen.getByTestId('custom-from-earlier'));
    expect(screen.getByTestId('custom-from').props.children).not.toBe(before);
    const end = screen.getByTestId('custom-to').props.children;
    await fireEvent.press(screen.getByTestId('custom-to-later'));
    expect(screen.getByTestId('custom-to').props.children).toBe(end);
  });

  it('shows an empty state when nothing counts in the period', async () => {
    await act(() => setFinance({ ...getFinance(), transactions: [] }));
    await renderScreen(<CashFlowScreen />);
    expect(screen.getByTestId('cash-flow-empty')).toBeTruthy();
    expect(screen.queryByTestId('cash-flow-chart')).toBeNull();
  });
});
