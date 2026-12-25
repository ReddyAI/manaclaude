import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { renderScreen } from '../../planning/__tests__/helpers';
import {
  DEFAULT_SETTINGS,
  addMonthsToMonth,
  monthOf,
  todayLocal,
  type FinanceDataset,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { BudgetsScreen } from '../BudgetsScreen';
import { copyBudgetsFromPreviousMonth, removeBudget, saveBudget } from '../actions';

jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));

const thisMonth = monthOf(todayLocal());
const lineOf = (d: FinanceDataset, categoryId: string, month = thisMonth) =>
  d.budgets.find((b) => b.categoryId === categoryId && b.month === month);

describe('Budgets', () => {
  beforeEach(async () => {
    (goTo as jest.Mock).mockClear();
    await act(() => {
      setFinance(createSampleData());
      updateSettings({
        ...DEFAULT_SETTINGS,
        flexBudgeting: undefined,
        collapsedBudgetGroups: undefined,
      });
    });
  });

  it('lists budget lines grouped by category group', async () => {
    await renderScreen(<BudgetsScreen />);
    expect(screen.getByTestId('budget-cat_groceries')).toBeTruthy();
    expect(screen.getByTestId('budget-cat_rent')).toBeTruthy();
    expect(screen.getByTestId('budget-left')).toBeTruthy();
  });

  it('opens the category for the month shown', async () => {
    await renderScreen(<BudgetsScreen />);
    await fireEvent.press(screen.getByLabelText('Previous month'));
    await fireEvent.press(screen.getByTestId('budget-cat_dining'));
    expect(goTo).toHaveBeenCalledWith(
      `/reports/category?id=cat_dining&side=spending&month=${addMonthsToMonth(thisMonth, -1)}`,
    );
    expect(screen.queryByTestId('budget-edit-sheet')).toBeNull();
  });

  it('goes straight to the amount in a month that has not come yet', async () => {
    const next = addMonthsToMonth(thisMonth, 1);
    await act(() => {
      copyBudgetsFromPreviousMonth(next);
    });
    await renderScreen(<BudgetsScreen />);
    await fireEvent.press(screen.getByLabelText('Next month'));
    await fireEvent.press(screen.getByTestId('budget-cat_dining'));
    await fireEvent.changeText(screen.getByTestId('budget-amount-input'), '525.50');
    await fireEvent.press(screen.getByTestId('budget-rollover-switch'));
    await fireEvent.press(screen.getByTestId('budget-save'));
    const line = lineOf(getFinance(), 'cat_dining', next);
    expect(line?.amount).toBe(52_550);
    expect(line?.rollover).toBe(true);
    expect(lineOf(getFinance(), 'cat_dining')?.amount).toBe(40_000);
  });

  it('groups by Flex type when Flex mode is on', async () => {
    await act(() => updateSettings({ flexBudgeting: true }));
    await renderScreen(<BudgetsScreen />);
    expect(screen.getByTestId('budget-group-fixed')).toBeTruthy();
    expect(screen.getByTestId('budget-group-flexible')).toBeTruthy();
    expect(screen.getByTestId('budget-group-non_monthly')).toBeTruthy();
  });

  it('shows the Spending Plan: income minus bills and savings', async () => {
    await renderScreen(<BudgetsScreen />);
    await fireEvent.press(screen.getByLabelText('Spending plan'));
    expect(screen.getByTestId('spending-plan')).toBeTruthy();
    expect(screen.getByTestId('plan-income')).toBeTruthy();
    expect(screen.getByTestId('plan-bills')).toBeTruthy();
    expect(screen.getByTestId('plan-savings')).toBeTruthy();
    expect(screen.getByTestId('plan-left')).toBeTruthy();
    expect(screen.getByTestId('plan-remaining')).toBeTruthy();
  });

  it('offers to copy last month into an empty next month', async () => {
    await renderScreen(<BudgetsScreen />);
    await fireEvent.press(screen.getByLabelText('Next month'));
    expect(screen.getByText(/No budgets for/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Copy last month's budgets"));
    const next = addMonthsToMonth(thisMonth, 1);
    expect(lineOf(getFinance(), 'cat_rent', next)).toBeTruthy();
    expect(screen.getByTestId('budget-cat_rent')).toBeTruthy();
  });

  it('folds a group shut, keeps its total showing, and remembers it', async () => {
    await renderScreen(<BudgetsScreen />);
    const group = () => within(screen.getByTestId('budget-group-grp_food'));
    expect(group().getByTestId('budget-cat_groceries')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('budget-group-header-grp_food'));
    expect(getSettings().collapsedBudgetGroups).toEqual(['grp_food']);
    expect(group().queryByTestId('budget-cat_groceries')).toBeNull();
    expect(group().getByText(/ (left|over)$/)).toBeTruthy();
    expect(
      screen.getByTestId('budget-group-header-grp_food').props.accessibilityState,
    ).toMatchObject({ expanded: false });
    // Other groups stay open.
    expect(screen.getByTestId('budget-cat_rent')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('budget-group-header-grp_food'));
    expect(getSettings().collapsedBudgetGroups).toEqual([]);
    expect(group().getByTestId('budget-cat_groceries')).toBeTruthy();
  });

  it('opens with the groups folded last time', async () => {
    await act(() => updateSettings({ collapsedBudgetGroups: ['grp_housing'] }));
    await renderScreen(<BudgetsScreen />);
    expect(screen.queryByTestId('budget-cat_rent')).toBeNull();
    expect(screen.getByTestId('budget-cat_groceries')).toBeTruthy();
  });

  it('collapses and expands every group at once', async () => {
    await act(() => updateSettings({ collapsedBudgetGroups: ['grp_housing', 'elsewhere'] }));
    await renderScreen(<BudgetsScreen />);
    const toggle = () => screen.getByTestId('budget-groups-toggle-all');
    expect(within(toggle()).getByText('Collapse all')).toBeTruthy();
    await fireEvent.press(toggle());
    expect(screen.queryByTestId('budget-cat_groceries')).toBeNull();
    expect(screen.queryByTestId('budget-cat_rent')).toBeNull();
    expect(within(toggle()).getByText('Expand all')).toBeTruthy();
    await fireEvent.press(toggle());
    expect(screen.getByTestId('budget-cat_rent')).toBeTruthy();
    // A key for a group not shown now is left alone.
    expect(getSettings().collapsedBudgetGroups).toEqual(['elsewhere']);
  });

  it('folds Flex groups under their own keys', async () => {
    await act(() => updateSettings({ flexBudgeting: true }));
    await renderScreen(<BudgetsScreen />);
    await fireEvent.press(screen.getByTestId('budget-group-header-fixed'));
    expect(getSettings().collapsedBudgetGroups).toEqual(['flex:fixed']);
    expect(screen.queryByTestId('budget-cat_rent')).toBeNull();
  });

  it('shows the INR total under the USD one in Both mode', async () => {
    await act(() => updateSettings({ displayCurrencyMode: 'BOTH' }));
    await renderScreen(<BudgetsScreen />);
    expect(screen.getByTestId('budget-left')).toBeTruthy();
    expect(screen.getAllByText(/₹/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$/).length).toBeGreaterThan(0);
  });
});

describe('budget actions', () => {
  beforeEach(async () => {
    await act(() => setFinance(createSampleData()));
  });

  it('can apply a change to later months', async () => {
    const earlier = addMonthsToMonth(thisMonth, -2);
    await act(() =>
      saveBudget({
        categoryId: 'cat_dining',
        month: earlier,
        amount: 99_900,
        currency: 'USD',
        rollover: false,
        flexType: 'flexible',
        applyToLaterMonths: true,
      }),
    );
    expect(lineOf(getFinance(), 'cat_dining', thisMonth)?.amount).toBe(99_900);
    expect(lineOf(getFinance(), 'cat_dining', addMonthsToMonth(thisMonth, -3))?.amount).toBe(
      40_000,
    );
  });

  it('adds a new line and keeps existing lines when copying a month', async () => {
    const next = addMonthsToMonth(thisMonth, 1);
    await act(() =>
      saveBudget({
        categoryId: 'cat_pets',
        month: next,
        amount: 5_000,
        currency: 'USD',
        rollover: false,
        flexType: null,
      }),
    );
    let copied = 0;
    await act(() => {
      copied = copyBudgetsFromPreviousMonth(next);
    });
    expect(copied).toBeGreaterThan(10);
    expect(lineOf(getFinance(), 'cat_pets', next)?.amount).toBe(5_000);
    await act(() => removeBudget(next, 'cat_pets'));
    expect(lineOf(getFinance(), 'cat_pets', next)).toBeUndefined();
  });
});
