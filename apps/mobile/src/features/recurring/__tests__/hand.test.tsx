import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DEFAULT_SETTINGS, type RecurringItem } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { held, json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { goLive } from '../../transactions/__tests__/live';
import { checkRecurring, itemFrom, newRecurringDraft } from '../recurringEdit';
import { RecurringScreen } from '../RecurringScreen';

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
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

/** Bills and subscriptions added and deleted by hand. All data is invented. */

const sample = createSampleData({ today: '2026-11-05' });
const POST = 'POST /v1/recurring';
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
beforeEach(async () => {
  await act(() => {
    setFinance(sample);
    updateSettings({ ...DEFAULT_SETTINGS });
  });
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

describe('the form', () => {
  it('gives the amount its sign from the kind', () => {
    const base = { ...newRecurringDraft('USD'), name: ' Gym ', amount: '25.00' };
    expect(checkRecurring('rec_user_x', base).body).toEqual({
      id: 'rec_user_x',
      name: 'Gym',
      kind: 'subscription',
      frequency: 'monthly',
      expectedAmount: -2_500,
      currency: 'USD',
      accountId: null,
      categoryId: null,
      nextDueDate: null,
      isVariable: false,
    });
    expect(checkRecurring('x', { ...base, kind: 'income' }).body?.expectedAmount).toBe(2_500);
    // A minus sign typed by habit does not flip it.
    expect(checkRecurring('x', { ...base, amount: '-25' }).body?.expectedAmount).toBe(-2_500);
  });

  it('says what to fix', () => {
    expect(
      checkRecurring('x', { ...newRecurringDraft('USD'), nextDueDate: '2026-02-30' }).problems,
    ).toEqual({
      name: 'Give it a name, for example the company.',
      amount: 'Enter how much it usually is.',
      nextDueDate: 'Enter the date as YYYY-MM-DD, or leave it empty.',
    });
    expect(
      checkRecurring('x', { ...newRecurringDraft('USD'), name: 'x', amount: '0' }).problems,
    ).toEqual({ amount: 'The amount has to be more than 0.' });
  });

  it('builds the item the backend would store', () => {
    const body = checkRecurring('rec_user_x', {
      ...newRecurringDraft('INR'),
      name: 'Rent',
      kind: 'bill',
      amount: '35,000',
    }).body!;
    expect(itemFrom(body)).toMatchObject({
      detectedBy: 'user',
      status: 'active',
      priceHistory: [],
      expectedAmount: -3_500_000,
    });
  });
});

describe('on the backend', () => {
  async function openAdd() {
    await renderScreen(<RecurringScreen />);
    await press('recurring-add');
    await type('add-recurring-name', 'Invented gym');
    await type('add-recurring-amount', '25');
    await press('add-recurring-frequency-monthly');
    await press('add-recurring-account-acc_checking');
  }
  const stored = (body: unknown): RecurringItem => itemFrom(body as Parameters<typeof itemFrom>[0]);

  it('adds one with one POST and shows it under Subscriptions', async () => {
    backend = await goLive(sample, {
      [POST]: (c) => json(201, { recurring: stored(c.body), created: true }),
    });
    await openAdd();
    await press('add-recurring-save');
    expect(backend.sent(POST)).toHaveLength(1);
    expect(backend.sent(POST)[0]!.body).toEqual({
      id: 'rec_user_test',
      name: 'Invented gym',
      kind: 'subscription',
      frequency: 'monthly',
      expectedAmount: -2_500,
      currency: 'USD',
      accountId: 'acc_checking',
      categoryId: null,
      nextDueDate: null,
      isVariable: false,
    });
    expect(getFinance().recurring.find((r) => r.id === 'rec_user_test')?.detectedBy).toBe('user');
    expect(screen.getByTestId('recurring-rec_user_test')).toBeTruthy();
  });

  it('a lost answer keeps the request; Try again sends the same, and one item results', async () => {
    const lost = held();
    let calls = 0;
    backend = await goLive(sample, {
      [POST]: (c) => {
        calls += 1;
        return calls === 1
          ? lost.promise
          : json(200, { recurring: stored(c.body), created: false });
      },
    });
    await openAdd();
    await fireEvent.press(screen.getByTestId('add-recurring-save'));
    await act(async () => {
      lost.fail();
      await settle();
    });
    expect(screen.getByTestId('add-recurring-unsure')).toHaveTextContent(
      /doesn't know whether "Invented gym" was added/,
    );
    await press('add-recurring-retry');
    expect(backend.sent(POST)).toHaveLength(2);
    expect(backend.sent(POST)[1]!.body).toEqual(backend.sent(POST)[0]!.body);
    expect(getFinance().recurring.filter((r) => r.id === 'rec_user_test')).toHaveLength(1);
  });

  it("shows the backend's refusal and keeps the form", async () => {
    backend = await goLive(sample, {
      [POST]: () =>
        json(400, { error: 'invalid_body', message: 'accountId: this account does not exist.' }),
    });
    await openAdd();
    await press('add-recurring-save');
    expect(screen.getByTestId('add-recurring-problem')).toHaveTextContent(
      'Not added. accountId: this account does not exist.',
    );
    expect(screen.getByTestId('add-recurring-save')).toBeTruthy();
  });

  it('deletes one added by hand only after a second tap; found ones have no Delete', async () => {
    const mine = itemFrom({
      id: 'rec_user_mine',
      name: 'Invented club',
      kind: 'subscription',
      frequency: 'monthly',
      expectedAmount: -1_000,
      currency: 'USD',
      accountId: null,
      categoryId: null,
      nextDueDate: '2026-11-20',
      isVariable: false,
    });
    const data = { ...sample, recurring: [...sample.recurring, mine] };
    backend = await goLive(data, {
      'DELETE /v1/recurring/rec_user_mine': () => json(200, { deleted: true }),
    });
    await renderScreen(<RecurringScreen />);
    const found = data.recurring.find((r) => r.detectedBy !== 'user' && r.status === 'active')!;
    await press(`recurring-${found.id}`);
    expect(screen.queryByTestId('recurring-delete')).toBeNull();

    await press(`recurring-rec_user_mine`);
    expect(screen.getByText(/Added by you\./)).toBeTruthy();
    await press('recurring-delete');
    expect(backend.sent('DELETE /v1/recurring/rec_user_mine')).toHaveLength(0);
    expect(screen.getByTestId('recurring-delete-confirm')).toBeTruthy();
    await press('recurring-delete');
    expect(backend.sent('DELETE /v1/recurring/rec_user_mine')).toHaveLength(1);
    await waitFor(() =>
      expect(getFinance().recurring.some((r) => r.id === 'rec_user_mine')).toBe(false),
    );
  });

  it('with sample data on screen, keeps it on this phone and sends nothing', async () => {
    await renderScreen(<RecurringScreen />);
    await press('recurring-add');
    expect(screen.getByTestId('add-recurring-local')).toBeTruthy();
    await type('add-recurring-name', 'Invented paper');
    await type('add-recurring-amount', '4');
    await press('add-recurring-save');
    expect(getFinance().recurring.some((r) => r.name === 'Invented paper')).toBe(true);
  });
});
