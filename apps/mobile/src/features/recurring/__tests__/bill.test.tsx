import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import {
  addDays,
  DEFAULT_SETTINGS,
  todayLocal,
  type FinanceDataset,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { useLocalSearchParams } from 'expo-router';
import { Linking } from 'react-native';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { held, json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { goBack, goTo } from '../../../navigation/navigate';
import { renderScreen } from '../../planning/__tests__/helpers';
import { goLive } from '../../transactions/__tests__/live';
import { checkBilling } from '../BillingSection';
import { cancelSteps, guessBilledBy } from '../billing';
import { BillScreen } from '../BillScreen';
import { itemFrom } from '../recurringEdit';

jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(() => ({ id: 'rec_netflix' })),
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

/** One bill's own page. All data is invented. */

const today = todayLocal();
const find = (id: string) => getFinance().recurring.find((r) => r.id === id)!;
const text = (id: string) => screen.getByTestId(id).props.children as string;
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};
const type = (id: string, value: string) => fireEvent.changeText(screen.getByTestId(id), value);

const closed = (id: string) =>
  waitFor(() => expect(screen.queryByTestId(id)).toBeNull(), { timeout: 3000 });

/** Netflix with these charges only: a day and an amount each, the newest first. */
function withCharges(
  charges: [string, number][],
  patch: Partial<RecurringItem> = {},
): FinanceDataset {
  const data = createSampleData();
  const like = data.transactions.find((t) => t.recurringId === 'rec_netflix')!;
  const made = charges.map(([date, amount], i): Transaction => ({
    ...like,
    id: `t${i}`,
    date,
    amount,
    originalAmount: amount,
  }));
  data.transactions = [
    ...made,
    ...data.transactions.filter((t) => t.recurringId !== 'rec_netflix'),
  ];
  data.recurring = data.recurring.map((r) =>
    r.id === 'rec_netflix'
      ? {
          ...r,
          expectedAmount: charges[0]?.[1] ?? r.expectedAmount,
          lastDate: charges[0]?.[0] ?? null,
          nextDueDate: addDays(today, 12),
          priceHistory: charges.map(([date, amount]) => ({ date, amount })).reverse(),
          ...patch,
        }
      : r,
  );
  return data;
}
const usual: [string, number][] = [
  [addDays(today, -18), -1_799],
  [addDays(today, -49), -1_799],
  [addDays(today, -79), -1_549],
];

async function show(data: FinanceDataset, id = 'rec_netflix') {
  jest.mocked(useLocalSearchParams).mockReturnValue({ id });
  await act(() => setFinance(data));
  await renderScreen(<BillScreen />);
}

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
beforeEach(async () => {
  jest.clearAllMocks();
  await act(() => updateSettings({ ...DEFAULT_SETTINGS, billingNotes: undefined }));
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

describe('what it says', () => {
  it('has the next charge, a year of it, every charge and the price rise', async () => {
    await show(withCharges(usual));
    expect(screen.getByText('Next charge Nov 17')).toBeTruthy();
    expect(screen.getByText('$17.99')).toBeTruthy();
    const yearly = within(screen.getByTestId('bill-yearly'));
    expect(yearly.getByText('$215.88')).toBeTruthy();
    const total = within(screen.getByTestId('bill-total'));
    expect(total.getByText('$51.47 since Aug 18')).toBeTruthy();
    expect(within(screen.getByTestId('bill-charges')).getAllByText(/^−\$/)).toHaveLength(3);
    expect(text('bill-increase')).toBe(
      'Up 16% on Sep 17, from $15.49 to $17.99. That is $30.00 more a year.',
    );
  });

  it('opens a charge, and unfolds the older ones in place', async () => {
    const eight = Array.from({ length: 8 }, (_, i): [string, number] => [
      addDays(today, -18 - 30 * i),
      -1_799,
    ]);
    await show(withCharges(eight));
    expect(screen.queryByTestId('bill-charge-t7')).toBeNull();
    await press('bill-all-charges');
    await press('bill-charge-t7');
    expect(screen.getByTestId('transaction-detail')).toBeTruthy();
    // Its bill is the page underneath, so that link only closes the sheet.
    await press('open-bill');
    expect(goTo).not.toHaveBeenCalled();
    await closed('transaction-detail');
  });

  it('says how to put the first charge there when it has none', async () => {
    await show(withCharges([]));
    expect(screen.getByTestId('bill-no-charges')).toBeTruthy();
    expect(screen.queryByTestId('bill-bars')).toBeNull();
    expect(screen.queryByTestId('bill-total')).toBeNull();
  });

  it('says a late one has not been charged yet, and asks about one that has gone quiet', async () => {
    await show(withCharges(usual, { nextDueDate: addDays(today, -4) }));
    expect(screen.getByText('Was due Nov 1, not charged yet')).toBeTruthy();
    expect(screen.queryByTestId('bill-quiet')).toBeNull();
    await act(() =>
      setFinance(
        withCharges([[addDays(today, -75), -1_799]], { nextDueDate: addDays(today, -45) }),
      ),
    );
    expect(text('bill-quiet')).toBe('Nothing since Aug 22. Did you cancel it?');
    await press('bill-still-running');
    expect(find('rec_netflix').nextDueDate! > today).toBe(true);
    expect(screen.queryByTestId('bill-quiet')).toBeNull();
  });

  it('says so when it is gone, and goes back to the list', async () => {
    await show(withCharges(usual), 'rec_nothing');
    await fireEvent.press(screen.getByText('Back to Recurring'));
    expect(goBack).toHaveBeenCalledWith('/recurring');
  });
});

describe('keeping, pausing, cancelling', () => {
  it('changes the decision', async () => {
    await show(withCharges(usual));
    await fireEvent.press(screen.getByLabelText('Keep'));
    expect(find('rec_netflix').decision).toBe('keep');
  });

  it('pauses it, resumes it, and takes it off the list once you cancelled it', async () => {
    await show(withCharges(usual));
    await press('recurring-pause');
    expect(find('rec_netflix').status).toBe('paused');
    expect(within(screen.getByTestId('bill-hero')).getByText('Paused')).toBeTruthy();
    await press('recurring-resume');
    expect(find('rec_netflix').status).toBe('active');
    await press('recurring-mark-cancelled');
    expect(find('rec_netflix')).toMatchObject({ status: 'cancelled', decision: 'cancel' });
    expect(within(screen.getByTestId('bill-hero')).getByText('Cancelled')).toBeTruthy();
    expect(screen.queryByLabelText('Keep')).toBeNull();
    await press('recurring-reactivate');
    expect(find('rec_netflix').status).toBe('active');
  });

  it('archives a bill, which has no Keep or Cancel', async () => {
    await show(createSampleData(), 'rec_rent');
    expect(screen.queryByLabelText('Keep')).toBeNull();
    await press('recurring-archive');
    expect(find('rec_rent').status).toBe('cancelled');
    expect(within(screen.getByTestId('bill-hero')).getByText('Archived')).toBeTruthy();
  });

  it('has the steps open when you decided to cancel, for whoever bills it', async () => {
    await show(withCharges(usual, { decision: 'cancel' }));
    expect(screen.getByText('Sign in to Netflix on its own site or app.')).toBeTruthy();
    await press('bill-billed-by');
    await press('billing-by-apple');
    await type('billing-link', 'streamflix.test/account');
    await press('billing-save');
    expect(getSettings().billingNotes).toEqual({
      rec_netflix: { billedBy: 'apple', link: 'https://streamflix.test/account' },
    });
    expect(screen.getByText('Choose Cancel Subscription.')).toBeTruthy();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await press('bill-open-link');
    expect(open).toHaveBeenCalledWith('https://streamflix.test/account');
    open.mockRestore();
  });

  it('keeps them folded away otherwise', async () => {
    await show(withCharges(usual, { decision: 'keep' }));
    expect(screen.queryByTestId('bill-billed-by')).toBeNull();
    await press('bill-cancel-toggle');
    expect(screen.getByTestId('bill-billed-by')).toBeTruthy();
  });
});

describe('who bills it', () => {
  it("is guessed from the bank's text", () => {
    expect(guessBilledBy('APPLE.COM/BILL 866-712-7753 CA')).toBe('apple');
    expect(guessBilledBy('GOOGLE *Invented Notes')).toBe('google_play');
    expect(guessBilledBy('PAYPAL *INVENTEDCO')).toBe('paypal');
    expect(guessBilledBy('Amazon Prime*2K4')).toBe('amazon');
    // A shop's own name is no store.
    expect(guessBilledBy('AMAZON MKTPL*4X')).toBeNull();
    expect(guessBilledBy('PINEAPPLE GROVE CAFE')).toBeNull();
    expect(cancelSteps('company', 'Netflix').steps[0]).toContain('Netflix');
  });

  it('takes an address the way people type it, and says what is wrong with others', () => {
    const base = { billedBy: undefined, link: '', note: '', endsOn: '' };
    expect(checkBilling(base).note).toEqual({});
    expect(checkBilling({ ...base, link: ' streamflix.test/account ' }).note).toEqual({
      link: 'https://streamflix.test/account',
    });
    expect(checkBilling({ ...base, link: 'my account page' }).link).toBeTruthy();
    expect(checkBilling({ ...base, link: 'javascript:alert(1)' }).note).toBeNull();
    expect(checkBilling({ ...base, endsOn: '2026-02-30' }).endsOn).toBeTruthy();
    expect(checkBilling({ ...base, note: ' Family plan ', endsOn: '2026-12-01' }).note).toEqual({
      note: 'Family plan',
      endsOn: '2026-12-01',
    });
  });
});

describe('changing it', () => {
  it('sends only what changed, and shows it at once', async () => {
    const data = withCharges(usual);
    const answer = held();
    backend = await goLive(data, { 'PATCH /v1/recurring/rec_netflix': () => answer.promise });
    await renderScreen(<BillScreen />);
    await press('bill-edit');
    await type('edit-bill-name', 'Films');
    await press('edit-bill-frequency-annual');
    await press('edit-bill-save');
    expect(backend.sent('PATCH /v1/recurring/rec_netflix')[0]!.body).toEqual({
      name: 'Films',
      frequency: 'annual',
    });
    expect(screen.getByText('Films')).toBeTruthy();
    // How often it comes moves the next one: a year after the last charge.
    expect(find('rec_netflix').nextDueDate).toBe('2027-10-18');
    // The name the bank has for it is kept, to find the next charge by.
    expect(find('rec_netflix').matches).toEqual([{ name: expect.stringContaining('netflix') }]);
    await act(async () => {
      answer.release(200, { recurring: { ...find('rec_netflix') } });
      await settle();
    });
    expect(find('rec_netflix').name).toBe('Films');
  });

  it('sends nothing when nothing changed, and keeps the form when a field is wrong', async () => {
    backend = await goLive(withCharges(usual));
    await renderScreen(<BillScreen />);
    await press('bill-edit');
    await type('edit-bill-amount', '');
    await press('edit-bill-save');
    expect(screen.getByText('Enter how much it usually is.')).toBeTruthy();
    await type('edit-bill-amount', '17.99');
    await press('edit-bill-save');
    await closed('edit-bill-save');
    expect(backend.sent('PATCH /v1/recurring/rec_netflix')).toHaveLength(0);
  });

  it('puts it back when the backend is older than the app, and says so', async () => {
    backend = await goLive(withCharges(usual), {
      'PATCH /v1/recurring/rec_netflix': () =>
        json(400, { error: 'invalid_body', message: 'Unrecognized key: "name"' }),
    });
    await renderScreen(<BillScreen />);
    await press('bill-edit');
    await type('edit-bill-name', 'Films');
    await press('edit-bill-save');
    expect(find('rec_netflix').name).toBe('Netflix');
  });

  it('forgets a name you tied, with the charges that came by it', async () => {
    const data = withCharges(usual, { matches: [{ name: 'netflix com' }] });
    data.transactions = data.transactions.map((t) =>
      t.recurringId === 'rec_netflix' ? { ...t, rawName: 'NETFLIX.COM' } : t,
    );
    await show(data);
    await press('bill-forget-netflix com');
    expect(find('rec_netflix').matches).toEqual([]);
    expect(screen.queryByTestId('bill-names')).toBeNull();
  });
});

describe('deleting', () => {
  const mine = itemFrom({
    id: 'rec_user_mine',
    name: 'Invented club',
    kind: 'subscription',
    frequency: 'monthly',
    expectedAmount: -1_000,
    currency: 'USD',
    accountId: null,
    categoryId: null,
    nextDueDate: addDays(today, 15),
    isVariable: false,
  });
  const DELETE = 'DELETE /v1/recurring/rec_user_mine';
  const data = () => {
    const sample = createSampleData();
    return { ...sample, recurring: [...sample.recurring, mine] };
  };

  it('is there only for one you added, and only after a second tap', async () => {
    backend = await goLive(data(), { [DELETE]: () => json(200, { deleted: true }) });
    jest.mocked(useLocalSearchParams).mockReturnValue({ id: 'rec_user_mine' });
    await renderScreen(<BillScreen />);
    expect(screen.getByText('Every month, added by you')).toBeTruthy();
    await press('recurring-delete-start');
    expect(backend.sent(DELETE)).toHaveLength(0);
    await press('recurring-delete');
    expect(backend.sent(DELETE)).toHaveLength(1);
    expect(goBack).toHaveBeenCalledWith('/recurring');
    expect(getFinance().recurring.some((r) => r.id === 'rec_user_mine')).toBe(false);
    // The page still shows what it was while it slides away.
    expect(screen.queryByTestId('bill-missing')).toBeNull();
  });

  it('has none for one the backend found', async () => {
    await show(withCharges(usual));
    expect(screen.queryByTestId('recurring-delete-start')).toBeNull();
  });

  it('a lost answer keeps the page; trying again sends it once more', async () => {
    const lost = held();
    let calls = 0;
    backend = await goLive(data(), {
      [DELETE]: () => {
        calls += 1;
        return calls === 1 ? lost.promise : json(200, { deleted: true });
      },
    });
    jest.mocked(useLocalSearchParams).mockReturnValue({ id: 'rec_user_mine' });
    await renderScreen(<BillScreen />);
    await press('recurring-delete-start');
    await fireEvent.press(screen.getByTestId('recurring-delete'));
    await act(async () => {
      lost.fail();
      await settle();
    });
    expect(screen.getByTestId('recurring-delete-unsure')).toBeTruthy();
    expect(find('rec_user_mine')).toBeTruthy();
    await press('recurring-delete');
    expect(backend.sent(DELETE)).toHaveLength(2);
    expect(find('rec_user_mine')).toBeUndefined();
  });
});
