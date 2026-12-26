import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import {
  addDays,
  DEFAULT_SETTINGS,
  todayLocal,
  type Account,
  type Transaction,
} from '@manaclaude/shared';
import { resetBackendForTests } from '../../../data/backend/sync';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance } from '../../../data/store';
import { Button } from '../../../design/components/Button';
import { Screen } from '../../../design/components/Screen';
import { goTo } from '../../../navigation/navigate';
import { CashQuickAddButton, CashQuickAddSheet } from '../../transactions/CashQuickAdd';
import { resetFinance } from '../../transactions/__tests__/helpers';
import { goLive } from '../../transactions/__tests__/live';
import { json } from '../../../data/backend/__tests__/helpers';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { stopAssistant } from '../assistant';
import { setPaceForTests } from '../hands';
import { getAssistant } from '../state';
import { letItRun, reply, Root, tell, until } from './helpers';

// A plain view, so that a reference to one is the node itself, as it is on a phone and in a browser.
jest.mock('react-native/Libraries/Components/View/View', () => ({
  __esModule: true,
  default: 'View',
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const today = todayLocal();
let before: Set<string>;
const added = () => getFinance().transactions.filter((t) => !before.has(t.id));

beforeAll(letItRun);
beforeEach(async () => {
  jest.clearAllMocks();
  setPaceForTests(0.05);
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  before = new Set(resetFinance().transactions.map((t) => t.id));
  await act(() => updateSettings({ ...DEFAULT_SETTINGS }));
  await render(
    <Root>
      <Screen title="Transactions" overlay={<CashQuickAddButton />}>
        {null}
      </Screen>
    </Root>,
  );
});
afterEach(() => act(() => stopAssistant()));

it('fills the form, saves it and opens the entry', async () => {
  const line = await tell('Add an expense of $45 at Shell for gas yesterday at 6:30 pm', 'done');
  expect(added()).toEqual([
    expect.objectContaining({
      amount: -4_500,
      currency: 'USD',
      name: 'Shell',
      categoryId: 'cat_gas',
      date: addDays(today, -1),
      notes: 'At 6:30 PM',
    }),
  ]);
  expect(line).toBe(
    'Added: $45.00 spent, Shell, Gas, yesterday. Gas is a guess from your words. The time is in its note. It is open for you to check.',
  );
  expect(goTo).toHaveBeenCalledWith(`/transactions/${added()[0]!.id}`);
  await waitFor(() => expect(screen.queryByTestId('cash-sheet')).toBeNull());
});

it('notes what it was for when the category does not say so', async () => {
  await tell('spent $6 at Corner Store on snacks for the office', 'done');
  expect(added()).toEqual([
    expect.objectContaining({ name: 'Corner Store', notes: expect.stringMatching(/snacks/i) }),
  ]);
});

it('asks for what is missing, one thing at a time', async () => {
  expect(await tell('add an expense', 'asking')).toBe('How much was it, and what was it for?');
  expect(await reply('no idea', 'asking')).toBe("I didn't see an amount in that. How much was it?");
  expect(added()).toHaveLength(0);
  // The words of the first answer were kept, but no category goes with them.
  expect(await reply('12.50', 'asking')).toMatch(/^Which category/);
  await fireEvent.press(screen.getByText('Coffee'));
  await until('done');
  expect(added()).toEqual([
    expect.objectContaining({ amount: -1_250, categoryId: 'cat_coffee', date: today }),
  ]);
});

it('asks which amount was meant when the words could be two', async () => {
  // Said out loud. The first is what a phone may write for it.
  expect(await tell('Add an expense at Shell for gas', 'asking')).toBe('How much was it?');
  expect(await reply('12:50', 'asking')).toBe('Was it 12.50 or 1250?');
  await fireEvent.press(screen.getByText('12.50'));
  await until('done');
  await tell('twelve fifty at Shell for gas', 'asking');
  expect(getAssistant()!.line).toBe('Was it 12.50 or 1250?');
  await reply('Twelve hundred and fifty.', 'done');
  // The newest comes first.
  expect(added().map((t) => [t.amount, t.name, t.notes])).toEqual([
    [-125_000, 'Shell', null],
    [-1_250, 'Shell', null],
  ]);
});

it('asks about a day that has not come yet', async () => {
  expect(await tell('spent $5 on coffee tomorrow', 'asking')).toBe(
    "Nov 6 hasn't come yet. Which day was it?",
  );
  await fireEvent.press(screen.getByText('Yesterday'));
  await until('done');
  expect(added()[0]!.date).toBe(addDays(today, -1));
});

it('waits for the form on a device that is slow to open it', async () => {
  function SlowToOpen() {
    const [open, setOpen] = useState(false);
    return (
      <Screen title="Home">
        <Button
          label="Add cash"
          testID="cash-quick-add"
          onPress={() => setTimeout(() => setOpen(true), 300)}
        />
        <CashQuickAddSheet visible={open} onClose={() => setOpen(false)} />
      </Screen>
    );
  }
  await screen.rerender(
    <Root>
      <SlowToOpen />
    </Root>,
  );
  expect(await tell('spent $6 on coffee', 'done')).toMatch(/^Added: \$6\.00 spent/);
  expect(added()).toHaveLength(1);
});

it('says so when the form never opens', async () => {
  await screen.rerender(
    <Root>
      <Screen title="Home">
        <Button label="Add cash" testID="cash-quick-add" onPress={() => {}} />
      </Screen>
    </Root>,
  );
  expect(await tell('spent $6 on coffee', 'stuck')).toBe(
    '"Add cash" was pressed, but nothing opened.',
  );
  expect(added()).toHaveLength(0);
});

it('asks which day it was when only the week or the month was said', async () => {
  expect(await tell('spent $40 on gas last week', 'asking')).toBe(
    'Which day was it, last week? Say it like Oct 29.',
  );
  expect(await reply('no idea', 'asking')).toBe(
    "I didn't see a day in that. Which day was it, last week? Say it like Oct 29.",
  );
  await reply('Oct 30', 'done');
  expect(added()).toEqual([
    expect.objectContaining({ amount: -4_000, categoryId: 'cat_gas', date: '2026-10-30' }),
  ]);
});

it('warns before it adds something the bank will report', async () => {
  expect(await tell('paid $30 at Kroger with my credit card', 'asking')).toMatch(/count it twice/);
  await fireEvent.press(screen.getByText("Don't add it"));
  expect(await until('told')).toBe('Nothing was added.');
  expect(added()).toHaveLength(0);
  await tell('paid $30 at Kroger with my credit card', 'asking');
  await fireEvent.press(screen.getByText('Add it as cash'));
  await until('done');
  expect(added()).toEqual([
    expect.objectContaining({ name: 'Kroger', categoryId: 'cat_groceries' }),
  ]);
});

it('uses the other wallet for rupees, and records money that came in', async () => {
  await tell('received 1200 rupees from dad for a gift under Other income', 'done');
  expect(added()).toEqual([
    expect.objectContaining({ amount: 120_000, currency: 'INR', name: 'Dad' }),
  ]);
});

it('reads the form that is open, while the last one is still sliding away', async () => {
  await tell('spent $5 on coffee beans', 'done');
  expect(await tell('spent $6 on coffee', 'done')).toContain('$6.00 spent, Coffee, today');
  expect(added()).toHaveLength(2);
});

it('stops at once when Stop is pressed', async () => {
  void tell('spent $45 at Shell on gas', 'done').catch(() => {});
  await waitFor(() => screen.getByTestId('cash-sheet'), { interval: 1 });
  await fireEvent.press(screen.getByTestId('assistant-stop'));
  expect(getAssistant()).toBeNull();
  await new Promise((r) => setTimeout(r, 100));
  expect(added()).toHaveLength(0);
  expect(screen.queryByTestId('assistant-layer')).toBeNull();
});

it('waits when the screen is touched, and keeps what was corrected by hand', async () => {
  void tell('spent $45 at Shell on gas', 'done').catch(() => {});
  await waitFor(
    () => {
      if (screen.getByTestId('cash-amount').props.children !== '$45') throw new Error('not yet');
    },
    { interval: 1 },
  );
  await fireEvent(screen.getByTestId('assistant-shield'), 'pressIn');
  expect(await until('paused')).toBe('Paused. You can use the app yourself.');
  // Whatever it was in the middle of is over before the form is changed by hand.
  await act(() => new Promise<void>((r) => setTimeout(r, 20)));
  expect(screen.queryByTestId('assistant-shield')).toBeNull();
  const back = screen.queryByTestId('cash-back');
  if (back) await fireEvent.press(back);
  await fireEvent.press(screen.getByTestId('pad-back'));
  await fireEvent.press(screen.getByTestId('pad-7'));
  await fireEvent.changeText(screen.getByTestId('cash-name'), 'Shell on Main');
  await fireEvent.press(screen.getByTestId('assistant-continue'));
  await until('done');
  expect(added()).toEqual([
    expect.objectContaining({ amount: -4_700, name: 'Shell on Main', categoryId: 'cat_gas' }),
  ]);
});

describe('without a cash account in that currency', () => {
  const noDollars = () => ({
    ...getFinance(),
    accounts: getFinance().accounts.filter((a) => !(a.type === 'cash' && a.currency === 'USD')),
  });
  let like: Account;
  const made = (body: unknown): Account => ({
    ...like,
    ...(body as Partial<Account>),
    id: 'acc_made',
    isDefaultCash: true,
  });
  let backend: Awaited<ReturnType<typeof goLive>>;
  let entries: Transaction[];
  const start = async (data = noDollars()) => {
    entries = [];
    like = getFinance().accounts.find((a) => a.type === 'cash')!;
    let now = data;
    backend = await goLive(data, {
      'GET /v1/dataset': () => json(200, now),
      'POST /v1/accounts/cash': ({ body }) => {
        const account = made(body);
        now = { ...now, accounts: [...now.accounts, account] };
        return json(201, { account });
      },
      'POST /v1/cash': () => {
        entries = added();
        return json(500, { error: 'stop', message: 'That is far enough.' });
      },
    });
  };
  afterEach(() => backend.restore());
  const ASKS =
    "You don't have a USD cash account yet. I can make one and put this in it. How much cash did you have before this?";

  it('offers to make one, and goes on with the same request', async () => {
    const data = noDollars();
    const rupees = data.accounts.map((a) => (a.type === 'cash' ? { ...a, name: 'Wallet' } : a));
    await start({ ...data, accounts: rupees });
    expect(await tell('Add $12 for lunch', 'asking')).toBe(ASKS);
    expect(await reply('not sure', 'asking')).toBe(
      "I didn't see an amount in that. How much cash did you have before this?",
    );
    expect(await reply('80 dollars', 'stuck')).toContain(
      'I made the cash account "Wallet USD" for it, with $80.00 in it before this.',
    );
    expect(backend.sent('POST /v1/accounts/cash')[0]!.body).toMatchObject({
      name: 'Wallet USD',
      currency: 'USD',
      balance: 8_000,
      isDefault: true,
    });
    expect(entries).toEqual([
      expect.objectContaining({ amount: -1_200, accountId: 'acc_made', currency: 'USD' }),
    ]);
  });

  it('starts at nothing with a tap', async () => {
    const data = noDollars();
    await start({ ...data, accounts: data.accounts.filter((a) => a.type !== 'cash') });
    await tell('Add $12 for lunch', 'asking');
    await fireEvent.press(screen.getByText('Start at $0'));
    expect(await until('stuck')).toContain('I made the cash account "Wallet" for it.');
    expect(backend.sent('POST /v1/accounts/cash')[0]!.body).toMatchObject({
      name: 'Wallet',
      balance: 0,
    });
  });

  it('makes nothing when you say no', async () => {
    await start();
    await tell('Add $12 for lunch', 'asking');
    await fireEvent.press(screen.getByText("Don't add it"));
    expect(await until('told')).toBe('Nothing was added.');
    expect(backend.sent('POST /v1/accounts/cash')).toHaveLength(0);
    expect(added()).toHaveLength(0);
  });
});

it('hears "add" where the phone wrote "at"', async () => {
  await tell('At $12 for lunch', 'done');
  expect(added()).toEqual([expect.objectContaining({ amount: -1_200, categoryId: 'cat_dining' })]);
});

it('says so when the backend did not take it', async () => {
  const backend = await goLive(getFinance(), {
    'POST /v1/cash': () => json(400, { error: 'bad', message: 'The wallet is closed.' }),
  });
  try {
    expect(await tell('spent $45 at Shell on gas', 'stuck')).toBe(
      "It wasn't saved, so it was taken off the list again.",
    );
    expect(goTo).not.toHaveBeenCalled();
    expect(added()).toHaveLength(0);
  } finally {
    backend.restore();
  }
});
