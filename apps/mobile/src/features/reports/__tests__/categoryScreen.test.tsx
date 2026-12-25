import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { goTo } from '../../../navigation/navigate';
import { CategoryScreen } from '../CategoryScreen';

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

const thisMonth = '2026-11';
const budgetOf = (categoryId: string, month = thisMonth) =>
  getFinance().budgets.find((b) => b.categoryId === categoryId && b.month === month);
const opened = () => (goTo as jest.Mock).mock.calls.at(-1)?.[0] as string;

describe('A category on its own', () => {
  beforeEach(async () => {
    (goTo as jest.Mock).mockClear();
    mockParams = { id: 'cat_groceries' };
    await act(() => {
      setFinance(createSampleData());
      updateSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('shows what this month came to beside a usual one', async () => {
    await renderScreen(<CategoryScreen />);
    expect(screen.getByText('Groceries')).toBeTruthy();
    expect(screen.getByText('Spent in November')).toBeTruthy();
    expect(screen.getByTestId('category-usual').props.children).toMatch(
      /^\$[\d,]+ in a usual month$/,
    );
    expect(screen.getByTestId('category-budget')).toBeTruthy();
    expect(screen.getByTestId('category-shops')).toBeTruthy();
  });

  it('turns to another month from its bar, and stops at this one', async () => {
    await renderScreen(<CategoryScreen />);
    expect(screen.getByLabelText('Next month').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId('category-bars-10'));
    expect(screen.getByText('Spent in October')).toBeTruthy();
    expect(screen.getByTestId('category-usual').props.children).toMatch(
      /^(\$[\d,]+ (more|less) than usual|A usual month)$/,
    );
    await fireEvent.press(screen.getByLabelText('Next month'));
    expect(screen.getByText('Spent in November')).toBeTruthy();
  });

  it('opens on the month it was asked for, and never on one still to come', async () => {
    mockParams = { id: 'cat_groceries', month: '2026-08' };
    const { unmount } = await renderScreen(<CategoryScreen />);
    expect(screen.getByText('Spent in August')).toBeTruthy();
    await unmount();
    mockParams = { id: 'cat_groceries', month: '2027-02' };
    await renderScreen(<CategoryScreen />);
    expect(screen.getByText('Spent in November')).toBeTruthy();
  });

  it('lists the transactions of the month, and the rest one tap away', async () => {
    mockParams = { id: 'cat_groceries', month: '2026-10' };
    await renderScreen(<CategoryScreen />);
    const card = within(screen.getByTestId('category-transactions'));
    await fireEvent.press(card.getByTestId('category-see-all'));
    const query = new URLSearchParams(opened().split('?')[1]);
    expect(opened()).toMatch(/^\/transactions\/list\?/);
    expect([query.get('from'), query.get('to'), query.get('title')]).toEqual([
      '2026-10-01',
      '2026-10-31',
      'Groceries',
    ]);
  });

  it('keeps the dates of the report it was opened from', async () => {
    mockParams = {
      id: 'cat_groceries',
      side: 'spending',
      from: '2026-09-01',
      to: '2026-11-05',
    };
    await renderScreen(<CategoryScreen />);
    expect(screen.getByText('Sep 1 to Nov 5')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('category-report-dates'));
    expect(new URLSearchParams(opened().split('?')[1]).get('from')).toBe('2026-09-01');
  });

  it('changes its budget', async () => {
    await renderScreen(<CategoryScreen />);
    await fireEvent.press(screen.getByTestId('category-budget-edit'));
    await fireEvent.changeText(screen.getByTestId('budget-amount-input'), '525.50');
    await fireEvent.press(screen.getByTestId('budget-rollover-switch'));
    const before = budgetOf('cat_groceries')?.rollover;
    await fireEvent.press(screen.getByTestId('budget-save'));
    expect(budgetOf('cat_groceries')).toMatchObject({ amount: 52_550, rollover: !before });
    expect(within(screen.getByTestId('category-budget')).getByText(/of \$526/)).toBeTruthy();
  });

  it('refuses an amount that is not one', async () => {
    const before = budgetOf('cat_groceries')?.amount;
    await renderScreen(<CategoryScreen />);
    await fireEvent.press(screen.getByTestId('category-budget-edit'));
    await fireEvent.changeText(screen.getByTestId('budget-amount-input'), 'abc');
    await fireEvent.press(screen.getByTestId('budget-save'));
    expect(budgetOf('cat_groceries')?.amount).toBe(before);
  });

  it('removes its budget and offers a new one, with nothing to pick', async () => {
    await renderScreen(<CategoryScreen />);
    await fireEvent.press(screen.getByTestId('category-budget-edit'));
    await fireEvent.press(screen.getByTestId('budget-remove'));
    expect(budgetOf('cat_groceries')).toBeUndefined();
    await fireEvent.press(screen.getByTestId('category-budget-add'));
    await fireEvent.changeText(screen.getByTestId('budget-amount-input'), '300');
    await fireEvent.press(screen.getByTestId('budget-save'));
    expect(budgetOf('cat_groceries')?.amount).toBe(30_000);
  });

  it('has no budget for income', async () => {
    mockParams = { id: 'cat_paycheck' };
    await renderScreen(<CategoryScreen />);
    expect(screen.getByText('Came in in November')).toBeTruthy();
    expect(screen.queryByTestId('category-budget')).toBeNull();
    expect(screen.getByText('Where it came from')).toBeTruthy();
  });

  it('says so when nothing counts', async () => {
    mockParams = { id: 'cat_card_payment', side: 'spending' };
    await renderScreen(<CategoryScreen />);
    expect(screen.getByTestId('category-empty')).toBeTruthy();
    expect(screen.queryByTestId('category-shops')).toBeNull();
  });

  it('opens a transaction in place', async () => {
    mockParams = { id: 'cat_groceries', month: '2026-10' };
    await renderScreen(<CategoryScreen />);
    const [row] = within(screen.getByTestId('category-transactions')).getAllByTestId(/^txn-/);
    await fireEvent.press(row!);
    expect(screen.getByTestId('transaction-detail')).toBeTruthy();
  });
});
