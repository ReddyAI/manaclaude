import { act, fireEvent, screen } from '@testing-library/react-native';
import { DEFAULT_SETTINGS, todayLocal } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { goTo } from '../../../navigation/navigate';
import { CashFlowScreen } from '../CashFlowScreen';
import { CategoryTransactionsScreen } from '../CategoryTransactionsScreen';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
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
    const path = (goTo as jest.Mock).mock.calls[0]?.[0] as string;
    expect(path).toMatch(/^\/reports\/transactions\?category=cat_paycheck&side=income&from=/);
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

describe('Category transactions from the report', () => {
  beforeEach(async () => {
    await act(() => {
      setFinance(createSampleData());
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('lists the transactions behind a category amount', async () => {
    const today = todayLocal();
    mockParams = {
      category: 'cat_paycheck',
      side: 'income',
      from: `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}-01`,
      to: today,
    };
    await renderScreen(<CategoryTransactionsScreen />);
    expect(screen.getByText('Paycheck')).toBeTruthy();
    expect(screen.getByText(/^Income, \d+ transactions?$/)).toBeTruthy();
    expect(screen.queryByTestId('category-empty')).toBeNull();
  });

  it('says so when nothing counts', async () => {
    mockParams = { category: 'cat_card_payment', side: 'spending' };
    await renderScreen(<CategoryTransactionsScreen />);
    expect(screen.getByTestId('category-empty')).toBeTruthy();
  });
});
