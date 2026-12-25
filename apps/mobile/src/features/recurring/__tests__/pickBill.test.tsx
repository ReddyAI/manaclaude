import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import {
  addDays,
  DEFAULT_SETTINGS,
  todayLocal,
  type FinanceDataset,
  type Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { billsOf } from '../../../data/bills';
import { useLookups } from '../../../data/selectors';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { renderScreen } from '../../planning/__tests__/helpers';
import { goLive } from '../../transactions/__tests__/live';
import { TransactionDetailSheet } from '../../transactions/TransactionDetailSheet';
import { billOf, draftFrom, pickable, usualAlike, usualFrequency } from '../pickBill';

jest.mock('../recurringEdit', () => ({
  ...jest.requireActual('../recurringEdit'),
  newRecurringId: () => 'rec_user_test',
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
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

/** Tying a transaction to a bill from its own page. All data is invented. */

const today = todayLocal();
const find = (id: string) => getFinance().recurring.find((r) => r.id === id)!;
const txn = (id: string) => getFinance().transactions.find((t) => t.id === id)!;
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};
const closed = (id: string) =>
  waitFor(() => expect(screen.queryByTestId(id)).toBeNull(), { timeout: 3000 });

/** Sample data plus charges at an invented shop: a day and an amount each, the newest first. */
function withShop(charges: [string, number][], rawName = 'INVENTED FIBER 0042'): FinanceDataset {
  const data = createSampleData();
  const like = data.transactions.find((t) => t.recurringId === 'rec_internet')!;
  const made = charges.map(([date, amount], i): Transaction => ({
    ...like,
    id: `f${i}`,
    date,
    amount,
    originalAmount: amount,
    name: 'Invented Fiber',
    rawName,
    recurringId: null,
    merchantId: null,
  }));
  return { ...data, transactions: [...made, ...data.transactions] };
}
const steady: [string, number][] = [
  [addDays(today, -2), -5_900],
  [addDays(today, -33), -5_900],
  [addDays(today, -63), -5_500],
];

function Detail({ id }: { id: string }) {
  const lookups = useLookups();
  return (
    <TransactionDetailSheet
      txn={getFinance().transactions.find((t) => t.id === id)!}
      lookups={lookups}
      onClose={onClose}
    />
  );
}
const onClose = jest.fn();

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
beforeEach(async () => {
  jest.clearAllMocks();
  await act(() => updateSettings({ ...DEFAULT_SETTINGS }));
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

describe('what it suggests', () => {
  it('tells how often from the days between charges', () => {
    expect(usualFrequency([])).toBe('monthly');
    expect(usualFrequency(['2026-10-01'])).toBe('monthly');
    expect(usualFrequency(['2026-10-01', '2026-10-08', '2026-10-15'])).toBe('weekly');
    expect(usualFrequency(['2026-09-04', '2026-09-18', '2026-10-02'])).toBe('biweekly');
    expect(usualFrequency(['2026-08-30', '2026-10-02', '2026-10-31'])).toBe('monthly');
    expect(usualFrequency(['2026-01-10', '2026-04-11', '2026-07-10'])).toBe('quarterly');
    expect(usualFrequency(['2025-10-31', '2026-10-31'])).toBe('annual');
  });

  it('brings along all of a name, or only those of this price where it has several', () => {
    const data = withShop(steady);
    expect(usualAlike(data.transactions[0]!, data.transactions)).toBe('all');
    const store = withShop([
      [addDays(today, -2), -299],
      [addDays(today, -5), -1_199],
      [addDays(today, -33), -299],
    ]);
    expect(usualAlike(store.transactions[0]!, store.transactions)).toBe('about');
  });

  it('puts the ones it looks like first, and leaves out other currencies and directions', () => {
    const data = withShop([[today, -7_999]], 'XFINITY MOBILE 800');
    const names = pickable(data.recurring, data.transactions[0]!).map((r) => r.id);
    expect(names[0]).toBe('rec_internet');
    expect(names).not.toContain('rec_paycheck');
  });

  it('fills in a new one from the charge and its like', () => {
    const data = withShop(steady);
    expect(draftFrom(data.transactions[0]!, data.transactions, undefined, today)).toEqual({
      name: 'Invented Fiber',
      kind: 'bill',
      amount: '59.00',
      currency: 'USD',
      frequency: 'monthly',
      nextDueDate: '2026-12-03',
      accountId: 'acc_checking',
      categoryId: 'cat_internet',
      isVariable: false,
    });
  });
});

describe('from a transaction', () => {
  it('ties it to a bill with every other charge of that name', async () => {
    await act(() => setFinance(withShop(steady)));
    await renderScreen(<Detail id="f0" />);
    expect(screen.queryByTestId('open-bill')).toBeNull();
    await press('pick-bill');
    await press('bill-pick-rec_internet');
    expect(
      within(screen.getByTestId('bill-alike-all')).getByText('2 more so far, and each new one'),
    ).toBeTruthy();
    await press('bill-pick-save');
    expect(['f0', 'f1', 'f2'].map((id) => txn(id).recurringId)).toEqual(
      Array(3).fill('rec_internet'),
    );
    // Only the one you opened counts as set by you.
    expect(txn('f0').userEditedFields).toContain('recurringId');
    expect(txn('f1').userEditedFields).not.toContain('recurringId');
    expect(find('rec_internet').matches).toEqual([{ name: expect.stringContaining('fiber') }]);
    await closed('bill-pick-sheet');
    // The page now says which bill it is, and opens it.
    await press('open-bill');
    expect(onClose).toHaveBeenCalled();
    expect(goTo).toHaveBeenCalledWith('/recurring/rec_internet');
  });

  it('ties only this one when you say so', async () => {
    await act(() => setFinance(withShop(steady)));
    await renderScreen(<Detail id="f0" />);
    await press('pick-bill');
    await press('bill-pick-rec_internet');
    await press('bill-alike-none');
    await press('bill-pick-save');
    expect(txn('f0').recurringId).toBe('rec_internet');
    expect(txn('f1').recurringId).toBeNull();
    expect(find('rec_internet').matches ?? []).toEqual([]);
  });

  it('goes back to the list from the second question', async () => {
    await act(() => setFinance(withShop(steady)));
    await renderScreen(<Detail id="f0" />);
    await press('pick-bill');
    await press('bill-pick-rec_internet');
    await press('bill-pick-back');
    expect(screen.getByTestId('bill-pick-new')).toBeTruthy();
    expect(txn('f0').recurringId).toBeNull();
  });

  it('makes a new bill from it, on the backend, then ties it and those like it', async () => {
    const data = withShop(steady);
    backend = await goLive(data, {
      'POST /v1/recurring': (c) =>
        json(201, {
          recurring: {
            ...(c.body as object),
            merchantId: null,
            lastDate: null,
            status: 'active',
            decision: null,
            priceHistory: [],
            detectedBy: 'user',
            aiConfidence: null,
          },
          created: true,
        }),
      'POST /v1/recurring/rec_user_test/charges': () =>
        json(200, { recurring: find('rec_user_test'), transactions: [] }),
    });
    await renderScreen(<Detail id="f0" />);
    await press('pick-bill');
    await press('bill-pick-new');
    expect(screen.getByTestId('add-recurring-name').props.value).toBe('Invented Fiber');
    await press('add-recurring-save');
    expect(backend.sent('POST /v1/recurring')[0]!.body).toMatchObject({
      id: 'rec_user_test',
      expectedAmount: -5_900,
      categoryId: 'cat_internet',
    });
    expect(backend.sent('POST /v1/recurring/rec_user_test/charges')[0]!.body).toEqual({
      transactionId: 'f0',
      alike: 'all',
    });
    expect(txn('f2').recurringId).toBe('rec_user_test');
    // A price that went from $55 to $59 is still one bill, with both in its history.
    expect(find('rec_user_test').priceHistory.map((p) => p.amount)).toEqual([
      -5_500, -5_900, -5_900,
    ]);
  });

  it('takes a wrong one off its bill for good', async () => {
    await act(() => setFinance(createSampleData()));
    const charge = getFinance().transactions.find((t) => t.recurringId === 'rec_netflix')!;
    await renderScreen(<Detail id={charge.id} />);
    expect(within(screen.getByTestId('open-bill')).getByText('Netflix')).toBeTruthy();
    await press('pick-bill');
    await press('bill-untie');
    expect(txn(charge.id)).toMatchObject({ recurringId: null });
    expect(txn(charge.id).userEditedFields).toContain('recurringId');
    // It is not picked up again by its name.
    expect(billOf(billsOf(getFinance()), txn(charge.id))).toBeUndefined();
    await closed('open-bill');
  });

  it('offers nothing on money moved between your own accounts', async () => {
    await act(() => setFinance(createSampleData()));
    const moved = getFinance().transactions.find((t) => t.transferLinkId !== null)!;
    await renderScreen(<Detail id={moved.id} />);
    expect(screen.queryByTestId('pick-bill')).toBeNull();
  });
});
