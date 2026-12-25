import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  type FinanceDataset,
  type PlannedCost,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { setFinance } from '../../../data/store';
import { goTo, goToScreen } from '../../../navigation/navigate';
import { pickDate } from '../../../design/components/__tests__/pickDate';
import { renderScreen } from '../../planning/__tests__/helpers';
import { savePlannedCost, setPlannedIncome } from '../actions';
import { BudgetsScreen } from '../BudgetsScreen';

jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
}));

/** The spending plan of November 2026, on the 5th. Invented data only. */

const sample = createSampleData({ today: '2026-11-05' });
const trip: PlannedCost = {
  id: 'cost_trip',
  name: 'Trip to Denver',
  amount: 400_00,
  currency: 'USD',
  date: '2026-11-20',
};

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);
const line = (id: string) => within(screen.getByTestId(`plan-${id}`));
const gone = (id: string) =>
  waitFor(() => expect(screen.queryByTestId(id)).toBeNull(), { timeout: 3000 });

async function openPlan(data: FinanceDataset = sample) {
  await act(() => setFinance(data));
  await renderScreen(<BudgetsScreen />);
  await fireEvent.press(screen.getByLabelText('Spending plan'));
}

beforeEach(async () => {
  jest.clearAllMocks();
  await act(() => {
    updateSettings({
      ...DEFAULT_SETTINGS,
      planning: undefined,
      plannedCosts: undefined,
      plannedIncome: undefined,
      flexBudgeting: undefined,
    });
  });
});

describe('the sum', () => {
  it('counts pay still to come and the bills of the month, and nothing you never set', async () => {
    await openPlan();
    expect(line('income').getByText(/^\$[\d,]+ in, \$8,431 of pay to come$/)).toBeTruthy();
    expect(line('bills').getByText(/^\$2,411 paid, \$762 to come$/)).toBeTruthy();
    expect(line('savings').getByText('$0')).toBeTruthy();
    expect(line('savings').getByText('Tap to put some away each month')).toBeTruthy();
    expect(line('set-aside').getByText("A month's share of Safe Road Insurance")).toBeTruthy();
    expect(screen.queryByTestId('plan-planned')).toBeNull();
    expect(screen.getByText(/ spent, about \$[\d,]+ a day for 26 days$/)).toBeTruthy();
  });

  it('opens Recurring from the bills line, and a bill from its row', async () => {
    await openPlan();
    await press('plan-bills');
    expect(goToScreen).toHaveBeenCalledWith('/recurring');
    const rent = within(screen.getByTestId('plan-bill-rec_rent'));
    expect(rent.getByText('Paid Nov 1')).toBeTruthy();
    expect(
      within(screen.getByTestId('plan-bill-rec_internet')).getByText('Due Nov 9'),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('plan-bill-rec_car_insurance')).getByText(
        "Every 6 months, a month's share",
      ),
    ).toBeTruthy();
    await press('plan-bill-rec_internet');
    expect(goTo).toHaveBeenCalledWith('/recurring/rec_internet');
  });

  it('says what was left over in a month that is done', async () => {
    await openPlan();
    await fireEvent.press(screen.getByLabelText('Previous month'));
    expect(screen.getByText('Left over in October')).toBeTruthy();
    expect(line('income').getByText('What came in')).toBeTruthy();
    expect(line('bills').getByText('Paid')).toBeTruthy();
    expect(screen.getByText(/^\$[\d,]+ of \$[\d,]+ spent$/)).toBeTruthy();
  });
});

describe('what you say yourself', () => {
  it('plans with your own income, and counts again when you take it away', async () => {
    await openPlan();
    await press('plan-income');
    expect(screen.getByTestId('plan-income-sheet-note')).toHaveTextContent(
      /^Without an amount of your own the plan counts what came in, \$[\d,]+, and the pay still to come, \$8,431\.$/,
    );
    expect(screen.queryByTestId('plan-income-sheet-clear')).toBeNull();
    await type('plan-income-sheet-input', '6000');
    await press('plan-income-sheet-save');
    expect(getSettings().plannedIncome).toEqual({
      '2026-11': { amount: 600_000, currency: 'USD' },
    });
    expect(line('income').getByText('$6,000')).toBeTruthy();
    expect(line('income').getByText(/^You set this\. \$[\d,]+ came in so far\.$/)).toBeTruthy();
    await gone('plan-income-sheet');

    await press('plan-income');
    expect(screen.getByTestId('plan-income-sheet-input').props.value).toBe('6000');
    await press('plan-income-sheet-clear');
    expect(getSettings().plannedIncome).toEqual({});
    expect(line('income').getByText(/ of pay to come$/)).toBeTruthy();
  });

  it('asks for an income when none is known, and keeps it for later months', async () => {
    const noPay = {
      ...sample,
      recurring: sample.recurring.filter((r) => r.kind !== 'income'),
      transactions: sample.transactions.filter((t) => t.amount < 0),
    };
    await openPlan(noPay);
    expect(screen.queryByTestId('plan-remaining')).toBeNull();
    expect(screen.getByText('Spent in November')).toBeTruthy();
    expect(
      line('income').getByText('What came in so far. Tap to say what you expect.'),
    ).toBeTruthy();
    await press('plan-set-income');
    await type('plan-income-sheet-input', '4,500');
    await press('plan-income-sheet-save');
    expect(screen.getByTestId('plan-remaining')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Next month'));
    expect(line('income').getByText('$4,500')).toBeTruthy();
    expect(line('income').getByText('As you set for November')).toBeTruthy();
  });

  it('takes savings off once you set them', async () => {
    await openPlan();
    await press('plan-savings');
    expect(screen.getByTestId('plan-savings-sheet-input').props.value).toBe('');
    await type('plan-savings-sheet-input', 'lots');
    expect(screen.getByText('Enter an amount like 1500 or 1499.50')).toBeTruthy();
    await type('plan-savings-sheet-input', '750');
    await press('plan-savings-sheet-save');
    expect(getSettings().planning).toMatchObject({ monthlyContribution: 750_00, currency: 'USD' });
    expect(line('savings').getByText('$750')).toBeTruthy();
    expect(line('savings').getByText('Every month')).toBeTruthy();
  });
});

describe('planned costs', () => {
  it('sets one aside from the moment you add it', async () => {
    await openPlan();
    expect(screen.getByTestId('planned-costs-none')).toBeTruthy();
    await press('planned-cost-add');
    await press('planned-cost-save');
    expect(screen.getByText('Give it a name.')).toBeTruthy();
    expect(screen.getByText('Enter an amount like 400 or 399.99')).toBeTruthy();
    expect(screen.getByText('Pick the day you expect to pay it.')).toBeTruthy();
    expect(getSettings().plannedCosts).toBeUndefined();

    await type('planned-cost-name', ' Winter tires ');
    await type('planned-cost-amount', '320.50');
    await pickDate('planned-cost-date', '2026-11-18');
    await press('planned-cost-save');
    const [saved] = getSettings().plannedCosts!;
    expect(saved).toEqual({
      id: saved!.id,
      name: 'Winter tires',
      amount: 320_50,
      currency: 'USD',
      date: '2026-11-18',
    });
    expect(line('planned').getByText('$321')).toBeTruthy();
    const row = within(screen.getByTestId(`planned-cost-${saved!.id}`));
    expect(row.getByText('Winter tires')).toBeTruthy();
  });

  it('lets go of the money once it is ticked as paid', async () => {
    await act(() => updateSettings({ plannedCosts: [trip] }));
    await openPlan();
    expect(line('planned').getByText('$400')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Trip to Denver is paid'));
    expect(getSettings().plannedCosts).toEqual([{ ...trip, paid: true }]);
    expect(screen.queryByTestId('plan-planned')).toBeNull();
    expect(within(screen.getByTestId('planned-cost-cost_trip')).getByText('Paid')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Trip to Denver is not paid yet'));
    expect(line('planned').getByText('$400')).toBeTruthy();
  });

  it('asks about a purchase that may have been it', async () => {
    const like = sample.transactions.find((t) => t.categoryId === 'cat_shopping')!;
    await act(() => updateSettings({ plannedCosts: [{ ...trip, date: '2026-11-04' }] }));
    await openPlan({
      ...sample,
      transactions: [
        { ...like, id: 'txn_air', name: 'Sky Air', amount: -395_00, date: '2026-11-03' },
        ...sample.transactions,
      ],
    });
    const row = within(screen.getByTestId('planned-cost-cost_trip'));
    expect(row.getByText('Paid already? Sky Air, $395.00')).toBeTruthy();
    await press('planned-cost-cost_trip');
    expect(screen.getByTestId('planned-cost-paid-note')).toHaveTextContent(
      'Was it Sky Air, $395.00 on Nov 3?',
    );
    await fireEvent(screen.getByTestId('planned-cost-paid'), 'valueChange', true);
    await press('planned-cost-save');
    expect(getSettings().plannedCosts).toEqual([{ ...trip, date: '2026-11-04', paid: true }]);
  });

  it('brings an unpaid one of an earlier month along, and deletes one', async () => {
    await act(() => updateSettings({ plannedCosts: [{ ...trip, date: '2026-10-12' }] }));
    await openPlan();
    expect(
      within(screen.getByTestId('planned-cost-cost_trip')).getByText('Was due Oct 12'),
    ).toBeTruthy();
    await press('planned-cost-cost_trip');
    await press('planned-cost-delete');
    expect(getSettings().plannedCosts).toEqual([]);
    expect(screen.getByTestId('planned-costs-none')).toBeTruthy();
  });

  it('keeps within what can be saved by dropping the oldest paid one', () => {
    const many = Array.from({ length: SETTINGS_LIMITS.plannedCosts }, (_, i): PlannedCost => ({
      ...trip,
      id: `cost_${i}`,
      date: i === 5 ? '2025-01-01' : i === 6 ? '2025-02-01' : '2024-01-01',
      ...(i === 5 || i === 6 ? { paid: true } : {}),
    }));
    updateSettings({ plannedCosts: many });
    savePlannedCost(trip);
    const ids = getSettings().plannedCosts!.map((c) => c.id);
    expect(ids).toHaveLength(SETTINGS_LIMITS.plannedCosts);
    expect(ids).toContain(trip.id);
    expect(ids).not.toContain('cost_5');
    expect(ids).toContain('cost_6');
  });
});

describe('Flex mode', () => {
  it('leads with what is left of the flexible money', async () => {
    await act(() => {
      setFinance(sample);
      updateSettings({ flexBudgeting: true });
    });
    await renderScreen(<BudgetsScreen />);
    expect(screen.getByText('Flexible money left in November')).toBeTruthy();
    const order = screen.getAllByTestId(/^budget-group-(flexible|fixed|non_monthly)$/);
    expect(order.map((g) => g.props.testID)).toEqual([
      'budget-group-flexible',
      'budget-group-fixed',
      'budget-group-non_monthly',
    ]);
  });
});

it('keeps the incomes of other months when one changes', () => {
  setPlannedIncome('2026-10', { amount: 1, currency: 'USD' });
  setPlannedIncome('2026-11', { amount: 2, currency: 'USD' });
  setPlannedIncome('2026-10', null);
  expect(getSettings().plannedIncome).toEqual({ '2026-11': { amount: 2, currency: 'USD' } });
});
