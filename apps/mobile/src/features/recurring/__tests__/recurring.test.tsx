import { act, fireEvent, screen, within } from '@testing-library/react-native';
import {
  DEFAULT_SETTINGS,
  addDays,
  lastDayOfMonth,
  monthOf,
  todayLocal,
  type FinanceDataset,
  type RecurringItem,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { renderScreen } from '../../planning/__tests__/helpers';
import { RecurringScreen } from '../RecurringScreen';
import { setDecision, setRecurringStatus } from '../actions';

jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));

const today = todayLocal();
const find = (id: string) => getFinance().recurring.find((r) => r.id === id)!;
const group = (id: string) => within(screen.getByTestId(`recurring-group-${id}`));
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

/** Sample data with some bills as the test needs them, and without the charges of those bills. */
async function show(
  changes: Record<string, Partial<RecurringItem>>,
  more: (data: FinanceDataset) => FinanceDataset = (d) => d,
) {
  const data = createSampleData();
  data.recurring = data.recurring.map((r) => ({ ...r, ...changes[r.id] }));
  data.transactions = data.transactions.filter((t) => !t.recurringId || !changes[t.recurringId]);
  await act(() => setFinance(more(data)));
  await renderScreen(<RecurringScreen />);
}

beforeEach(async () => {
  jest.clearAllMocks();
  await act(() => updateSettings({ ...DEFAULT_SETTINGS, recurringView: undefined }));
});

describe('Recurring', () => {
  // Netflix just went up and is due today; the internet bill is due early next month.
  const usual = {
    rec_internet: { nextDueDate: addDays(lastDayOfMonth(monthOf(today)), 3), lastDate: null },
    rec_netflix: {
      expectedAmount: -2_299,
      nextDueDate: today,
      lastDate: addDays(today, -31),
      priceHistory: [
        { date: addDays(today, -62), amount: -1_799 },
        { date: addDays(today, -31), amount: -2_299 },
      ],
    },
  };

  it('warns about a price increase with the percent and yearly cost', async () => {
    await show(usual);
    expect(screen.getByTestId('increase-rec_netflix').props.children).toContain('went up 28%');
  });

  it('groups active items into this month and after it, by kind inside each', async () => {
    await show(usual);
    const now = screen.getByTestId('recurring-group-this_month-subscription');
    expect(within(now).getByTestId('recurring-rec_netflix')).toBeTruthy();
    const later = screen.getByTestId('recurring-group-later-bill');
    expect(within(later).getByTestId('recurring-rec_internet')).toBeTruthy();
    expect(group('this_month').queryByTestId('recurring-rec_internet')).toBeNull();
    // The total due this month sits on this month's header; each item shows once.
    expect(group('this_month').getByTestId('recurring-due-total')).toBeTruthy();
    expect(screen.getAllByTestId('recurring-rec_netflix')).toHaveLength(1);
  });

  it('switches to a grid of cards and remembers it; a card opens the same page as a row', async () => {
    await show(usual);
    expect(screen.queryByTestId('recurring-grid')).toBeNull();
    await press('recurring-rec_netflix');
    await press('recurring-view-grid');
    expect(getSettings().recurringView).toBe('grid');
    expect(screen.getAllByTestId('recurring-grid').length).toBeGreaterThan(0);
    await press('recurring-rec_netflix');
    expect(goTo).toHaveBeenCalledTimes(2);
    expect(goTo).toHaveBeenLastCalledWith('/recurring/rec_netflix');
    await press('recurring-view-list');
    expect(screen.queryByTestId('recurring-grid')).toBeNull();
  });

  it('asks whether to keep one; Cancel it opens its page, where the steps are', async () => {
    await show(usual);
    await press('decide-keep-rec_netflix');
    expect(find('rec_netflix').decision).toBe('keep');
    expect(screen.queryByTestId('decide-rec_netflix')).toBeNull();
    await act(() => setDecision('rec_netflix', 'review'));
    await press('decide-cancel-rec_netflix');
    expect(find('rec_netflix').decision).toBe('cancel');
    expect(goTo).toHaveBeenLastCalledWith('/recurring/rec_netflix');
  });

  it('takes a paused one out of what is due and lists it under Paused', async () => {
    await show(usual);
    await act(() => setRecurringStatus('rec_netflix', 'paused'));
    expect(group('this_month').queryByTestId('recurring-rec_netflix')).toBeNull();
    expect(screen.queryByTestId('increase-rec_netflix')).toBeNull();
    expect(screen.getByText('Paused')).toBeTruthy();
  });

  it('folds away the ones you archived', async () => {
    await show(usual);
    await act(() => setRecurringStatus('rec_internet', 'cancelled'));
    expect(screen.queryByTestId('recurring-rec_internet')).toBeNull();
    expect(screen.getByText('Archived (1)')).toBeTruthy();
    await press('recurring-archived-toggle');
    await press('recurring-rec_internet');
    expect(goTo).toHaveBeenLastCalledWith('/recurring/rec_internet');
  });

  it('shows the monthly total in both currencies in Both mode', async () => {
    await act(() => updateSettings({ displayCurrencyMode: 'BOTH' }));
    await show(usual);
    expect(screen.getAllByText(/₹/).length).toBeGreaterThan(0);
  });
});

describe('what went through this month', () => {
  const charge = (data: FinanceDataset, id: string, date: string, amount: number, bill: string) => {
    const like = data.transactions.find((t) => t.accountId === find2(data, bill).accountId)!;
    return {
      ...like,
      id,
      date,
      amount,
      currency: 'USD',
      originalAmount: amount,
      originalCurrency: 'USD',
      name: find2(data, bill).name,
      rawName: find2(data, bill).name,
      recurringId: bill,
      splitParentId: null,
      isSplitParent: false,
      transferLinkId: null,
      excluded: false,
      kind: 'regular' as const,
      categoryId: find2(data, bill).categoryId,
    };
  };
  const find2 = (data: FinanceDataset, id: string) => data.recurring.find((r) => r.id === id)!;

  it('moves a bill to Paid with the day, the amount it really was and the next day', async () => {
    const next = addDays(lastDayOfMonth(monthOf(today)), 4);
    await show(
      { rec_internet: { nextDueDate: next, lastDate: today, expectedAmount: -7_999 } },
      (d) => ({
        ...d,
        transactions: [charge(d, 't_net', today, -8_250, 'rec_internet'), ...d.transactions],
      }),
    );
    const row = within(group('paid').getByTestId('recurring-rec_internet'));
    expect(row.getByText(/^Paid Nov 5, next Dec 4$/)).toBeTruthy();
    expect(row.getByText('−$82.50')).toBeTruthy();
    // Once: it isn't due again this month.
    expect(screen.getAllByTestId('recurring-rec_internet')).toHaveLength(1);
  });

  it('counts a charge that came in after the last nightly run as paid already', async () => {
    await show({ rec_internet: { nextDueDate: today, lastDate: addDays(today, -31) } }, (d) => ({
      ...d,
      transactions: [
        { ...charge(d, 't_net', today, -7_999, 'rec_internet'), recurringId: null },
        ...d.transactions,
      ],
    }));
    expect(group('paid').getByTestId('recurring-rec_internet')).toBeTruthy();
    expect(screen.queryByTestId('paid-rec_internet')).toBeNull();
  });

  it('keeps a bill that is a few days late in what is left to pay', async () => {
    await show({
      rec_internet: { nextDueDate: addDays(today, -3), lastDate: addDays(today, -34) },
    });
    const row = within(group('this_month').getByTestId('recurring-rec_internet'));
    expect(row.getByText(/^Was due Nov 2/)).toBeTruthy();
  });
});

describe('one that has gone quiet', () => {
  const quiet = { rec_gym: { nextDueDate: addDays(today, -40), lastDate: addDays(today, -71) } };

  it('asks whether you cancelled it; Yes archives it', async () => {
    await show(quiet);
    expect(screen.getByText('Did you cancel Iron Works Gym?')).toBeTruthy();
    expect(group('quiet').getByTestId('recurring-rec_gym')).toBeTruthy();
    await press('quiet-yes-rec_gym');
    expect(find('rec_gym')).toMatchObject({ status: 'cancelled', decision: 'cancel' });
    expect(screen.queryByTestId('quiet-rec_gym')).toBeNull();
  });

  it('No moves it to its next day and stops asking', async () => {
    await show(quiet);
    await press('quiet-no-rec_gym');
    expect(find('rec_gym').status).toBe('active');
    expect(find('rec_gym').nextDueDate! > today).toBe(true);
    expect(screen.queryByTestId('quiet-rec_gym')).toBeNull();
  });
});

it('says what goes out before the next payday, and what the bank holds after it', async () => {
  const only = ['rec_paycheck', 'rec_rent', 'rec_netflix'];
  await show(
    {
      rec_paycheck: { nextDueDate: addDays(today, 8) },
      rec_rent: { nextDueDate: addDays(today, 2) },
      rec_netflix: { nextDueDate: addDays(today, 3) },
    },
    (d) => ({
      ...d,
      recurring: d.recurring.filter((r) => only.includes(r.id)),
      accounts: d.accounts
        .filter((a) => a.id === 'acc_checking' || a.type === 'credit_card')
        .map((a) => (a.id === 'acc_checking' ? { ...a, balance: 500_000 } : a)),
    }),
  );
  const card = within(screen.getByTestId('before-payday'));
  expect(card.getByText('Before payday, Nov 13')).toBeTruthy();
  // Rent leaves the bank; the subscription goes on a card.
  expect(
    card.getByText(
      '2 due, 1 of them from your bank accounts. Those hold $5,000 now, $2,650 after.',
    ),
  ).toBeTruthy();
});

describe('recurring actions', () => {
  it('sets and clears a decision', async () => {
    await act(() => setFinance(createSampleData()));
    await act(() => setDecision('rec_spotify', 'review'));
    expect(find('rec_spotify').decision).toBe('review');
    await act(() => setRecurringStatus('rec_spotify', 'cancelled'));
    expect(find('rec_spotify')).toMatchObject({ status: 'cancelled', decision: 'cancel' });
  });
});
