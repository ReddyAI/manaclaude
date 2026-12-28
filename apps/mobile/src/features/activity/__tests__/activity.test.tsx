import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Change } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { api } from '../../../data/backend/client';
import { fakeBackend, json, settle } from '../../../data/backend/__tests__/helpers';
import { buildLookups } from '../../../data/selectors';
import { setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { setAssistant } from '../../assistant/state';
import { ActivityScreen } from '../ActivityScreen';
import {
  changeText,
  countsText,
  fieldLines,
  grouped,
  lineText,
  whoText,
  whyText,
} from '../activityText';
import { ItemHistory } from '../ItemHistory';

jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const data = createSampleData();
const txn = data.transactions.find((t) => t.amount < 0 && t.categoryId && !t.isSplitParent)!;
const lookups = buildLookups(data);
const names = {
  ...lookups,
  groupsById: new Map(data.categoryGroups.map((g) => [g.id, g])),
  tagsById: new Map(data.tags.map((t) => [t.id, t])),
};
const change = (id: number, patch: Partial<Change> = {}): Change => ({
  id,
  at: `2026-12-2${id % 10}T15:0${id % 10}:00.000Z`,
  request: `r${id}`,
  who: 'you',
  byName: null,
  what: 'changed',
  kind: 'transaction',
  item: txn.id,
  title: 'Greenleaf Florist',
  fields: {},
  detail: null,
  ...patch,
});
const said = (c: Change) => fieldLines(c, names).map((l) => lineText(l, c.what));

const LIST = 'GET /v1/changes';
let backend: ReturnType<typeof fakeBackend> | undefined;
const worker = (answer: (search: string) => Response) => {
  backend = fakeBackend({ [LIST]: ({ search }) => answer(search) });
  return backend;
};
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

beforeEach(() => {
  jest.clearAllMocks();
  setFinance(data);
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
});
afterEach(() => {
  backend?.restore();
  setAssistant(null);
});

describe('a change in words', () => {
  it('says who made it', () => {
    expect(whoText({ who: 'you', byName: null })).toBe('You');
    expect(whoText({ who: 'you', byName: 'Pixel 9' })).toBe('You, on Pixel 9');
    expect(whoText({ who: 'app', byName: 'Claude' })).toBe('Claude');
    expect(whoText({ who: 'app', byName: null })).toBe('A connected app');
    expect(whoText({ who: 'sync', byName: 'Demo Bank' })).toBe('Demo Bank, by its sync');
    expect(whoText({ who: 'outside', byName: 'GitHub' })).toBe('Outside the app, on GitHub');
  });

  it('gives each field by its name, with what it was before', () => {
    const groceries = data.categories.find((c) => c.name === 'Groceries')!;
    const c = change(1, {
      fields: {
        categoryId: ['cat_that_is_gone', groceries.id],
        amount: [-1250, -1500],
        currency: ['USD', 'USD'],
        excluded: [false, true],
        notes: [null, 'For Rosa'],
        tagIds: [[], ['tag_tax']],
        receiptId: ['rcp_1', null],
        // The app keeps these for itself.
        userEditedFields: [[], ['categoryId']],
        categorySource: ['ai', 'user'],
      },
    });
    expect(said(c)).toEqual([
      'Amount: −$15.00, before −$12.50',
      'Category: Groceries, before one deleted since',
      'Notes: For Rosa, before none',
      'Tags: Tax, before none',
      'Left out of reports: Yes, before No',
      'Receipt: None, before Linked',
    ]);
  });

  it('says an amount in its currency, of whatever it is', () => {
    // As the record holds it: a changed amount with the currency beside it.
    const currency = ['INR', 'INR'] as [string, string];
    for (const [kind, field, line] of [
      ['budget', 'amount', 'Amount: ₹500.00, before ₹400.00'],
      ['goal', 'targetAmount', 'Target: ₹500.00, before ₹400.00'],
      ['bill', 'expectedAmount', 'Amount: ₹500.00, before ₹400.00'],
      ['pass', 'startingBalance', 'Starting balance: ₹500.00, before ₹400.00'],
      ['money_back', 'amount', 'Amount: ₹500.00, before ₹400.00'],
      ['account', 'balance', 'Balance: ₹500.00, before ₹400.00'],
    ] as const)
      expect([
        kind,
        said(change(1, { kind, item: 'x', fields: { [field]: [40_000, 50_000], currency } })),
      ]).toEqual([kind, [line]]);
  });

  it('says interest as a rate, and the first day of the week by its name', () => {
    expect(
      said(change(1, { kind: 'account', fields: { interestRate: ['19.99', '24.99'] } })),
    ).toEqual(['Interest: 24.99%, before 19.99%']);
    const starts = (fields: Change['fields']) => said(change(1, { kind: 'settings', fields }));
    expect(starts({ weekStartsOn: [0, 1] })).toEqual(['Week starts on: Monday, before Sunday']);
    expect(starts({ weekStartsOn: [null, 0] })).toEqual(['Week starts on: Sunday, before none']);
  });

  it("never shows a card's code or PIN, only that it changed", () => {
    const c = change(1, {
      kind: 'pass',
      item: 'pass_1',
      title: 'Bookshop',
      fields: { code: ['set', 'another'], sealedPin: [null, 'set'] },
    });
    expect(said(c)).toEqual(['Code changed', 'PIN changed']);
  });

  it('names the settings, and leaves out what is too long', () => {
    const c = change(1, {
      kind: 'settings',
      item: 'app',
      title: null,
      fields: { aiEnabled: [false, true], look: ['midnight', 'warm'], planning: [null, { a: 1 }] },
    });
    expect(changeText(c)).toBe('Changed settings');
    expect(said(c)).toEqual([
      'AI: On, before Off',
      'Look: Warm, before Midnight',
      'Retirement assumptions changed',
    ]);
  });

  it('is a sentence for each kind of thing', () => {
    const text = (patch: Partial<Change>) => changeText(change(1, patch));
    expect(text({})).toBe('Changed Greenleaf Florist');
    expect(text({ what: 'added', kind: 'bill', title: 'Rent' })).toBe('Added the bill Rent');
    expect(text({ kind: 'budget', title: 'Groceries 2026-12' })).toBe(
      'Changed budget Groceries for December 2026',
    );
    expect(text({ what: 'deleted', kind: 'rule', title: 'Gas' })).toBe('Deleted rule Gas');
    expect(text({ what: 'ran', kind: 'run', who: 'sync', title: 'Demo Bank' })).toBe(
      'Synced Demo Bank',
    );
    expect(text({ what: 'ran', kind: 'run', who: 'import', title: 'nov.csv' })).toBe(
      'Imported nov.csv',
    );
    expect(text({ what: 'undone', kind: 'run', title: 'nov.csv' })).toBe(
      'Took back the import nov.csv',
    );
    expect(text({ what: 'refused', kind: 'sign_in', title: 'Old laptop' })).toBe(
      'Refused a wrong code from Old laptop',
    );
    expect(text({ what: 'added', kind: 'key', title: 'Claude' })).toBe('Gave Claude a key');
    expect(countsText({ added: 12, changed: 1 })).toBe('12 new entries, 1 changed');
    expect(countsText({ transaction: 1, newBills: 2 })).toBe(
      '1 transaction changed, 2 new bills found',
    );
    expect(countsText(undefined)).toBe('Nothing new');
  });

  it('says why the AI chose it', () => {
    const detail = {
      model: 'gpt-invented',
      confidence: 0.923,
      reason: 'A florist sells presents.',
    };
    expect(whyText(change(1, { detail }))).toBe(
      'Chosen by AI (gpt-invented), 92% sure: A florist sells presents.',
    );
    expect(whyText(change(1, { detail: { confidence: 0.9, reason: 'The usual one.' } }))).toBe(
      'The usual one.',
    );
    expect(whyText(change(1, { detail: { said: 'Add rent' } }))).toBeNull();
  });

  it('puts together what one action did, a run first', () => {
    const groups = grouped([
      change(9, { request: 'b' }),
      change(8, { request: 'a' }),
      change(7, { request: 'a', kind: 'run', what: 'ran' }),
      change(6, { request: 'a' }),
      change(5, { request: null }),
      change(4, { request: null }),
    ]);
    expect(groups.map((g) => g.changes.map((c) => c.id))).toEqual([[9], [7, 6, 8], [5], [4]]);
  });
});

describe('the Activity screen', () => {
  it('lists the newest first, with the sentence the assistant was given', async () => {
    worker(() =>
      json(200, {
        changes: [
          change(3, { who: 'assistant', detail: { said: 'Call it Greenleaf' } }),
          change(2, { item: 'txn_gone' }),
        ],
        next: null,
      }),
    );
    await render(<ActivityScreen />);
    expect(await screen.findByText('You said: "Call it Greenleaf"')).toBeTruthy();
    expect(screen.getByText("The app's assistant")).toBeTruthy();
    expect(screen.getByText(/It goes back 180 days/)).toBeTruthy();
    // One that is still there opens; one deleted since doesn't.
    await press('change-open-3');
    expect(goTo).toHaveBeenCalledWith(`/transactions/${txn.id}`);
    expect(screen.queryByTestId('change-open-2')).toBeNull();
  });

  it('asks the backend for who, what and words, and shows older ones', async () => {
    const b = worker((search) =>
      search.includes('before=2')
        ? json(200, { changes: [change(1, { title: 'Oldest' })], next: null })
        : json(200, { changes: [change(2)], next: 2 }),
    );
    await render(<ActivityScreen />);
    await screen.findByText('Changed Greenleaf Florist');
    await press('activity-older');
    expect(await screen.findByText('Changed Oldest')).toBeTruthy();
    await press('activity-who-sync');
    await press('activity-what-categories');
    await fireEvent.changeText(screen.getByTestId('activity-search'), ' florist ');
    await waitFor(() =>
      expect(b.calls.at(-1)!.search).toBe(
        '?who=sync&kind=category%2Ccategory_group%2Ctag&q=florist',
      ),
    );
  });

  it('shows the first few of many, and all on a tap', async () => {
    worker(() =>
      json(200, {
        changes: Array.from({ length: 9 }, (_, i) =>
          change(i + 1, { request: 'one', item: null, title: `Shop ${i + 1}` }),
        ).reverse(),
        next: null,
      }),
    );
    await render(<ActivityScreen />);
    await screen.findByText('Changed Shop 4');
    expect(screen.queryByText('Changed Shop 5')).toBeNull();
    await press('changes-all-9');
    expect(screen.getByText('Changed Shop 9')).toBeTruthy();
  });

  it('says so when there is nothing, or when the backend is older', async () => {
    worker(() => json(200, { changes: [], next: null }));
    const { unmount } = await render(<ActivityScreen />);
    expect(await screen.findByText('Nothing yet')).toBeTruthy();
    await unmount();
    backend!.restore();
    worker(() => json(404, { error: 'not_found', message: 'Not found.' }));
    await render(<ActivityScreen />);
    expect(await screen.findByText(/^Your backend needs an update first\./)).toBeTruthy();
  });

  it('needs a backend', async () => {
    setBackendConfigForTests({ url: '', token: '' });
    await render(<ActivityScreen />);
    expect(screen.getByText('Set up the backend first')).toBeTruthy();
  });
});

describe('the History of a transaction', () => {
  it('is asked for only when it is opened', async () => {
    const b = worker(() =>
      json(200, { changes: [change(3, { fields: { name: ['A', 'B'] } })], next: null }),
    );
    await render(<ItemHistory item={txn.id} />);
    await act(() => settle());
    expect(b.calls).toHaveLength(0);
    await press('item-history-show');
    expect(await screen.findByText('Name: B, before A')).toBeTruthy();
    expect(b.calls[0]!.search).toBe(`?item=${txn.id}`);
  });

  it('says so when nothing changed, or the backend is older', async () => {
    worker(() => json(200, { changes: [], next: null }));
    const { unmount } = await render(<ItemHistory item="txn_1" />);
    await press('item-history-show');
    expect(await screen.findByTestId('item-history-empty')).toBeTruthy();
    await unmount();
    backend!.restore();
    worker(() => json(404, { error: 'not_found', message: '' }));
    await render(<ItemHistory item="txn_1" />);
    await press('item-history-show');
    expect(await screen.findByText(/needs an update first/)).toBeTruthy();
  });
});

describe('what the assistant sends along with a change', () => {
  const work = (phase: 'acting' | 'yours', goal = 'Rename it to Café') =>
    setAssistant({
      phase,
      goal,
      line: '',
      choices: [],
      low: false,
      pointer: null,
      leaving: false,
    });
  /** The headers of each request, from a backend that does or doesn't keep a record. */
  const headersFrom = (keeps: boolean) => {
    const sent: Record<string, string>[] = [];
    const { http } = jest.requireActual<typeof import('../../../data/backend/client')>(
      '../../../data/backend/client',
    );
    const real = http.fetch;
    http.fetch = async (_url, init) => {
      sent.push(init!.headers as Record<string, string>);
      return new Response('{}', { headers: keeps ? { 'x-passbook-record': '1' } : {} });
    };
    backend = { restore: () => void (http.fetch = real) } as typeof backend;
    return sent;
  };

  it('is the sentence, once the backend is known to keep a record', async () => {
    setBackendConfigForTests({ url: 'https://new.demo.test', token: 'demo-token' });
    const sent = headersFrom(true);
    work('acting');
    await api('PATCH', '/v1/settings', {});
    await api('PATCH', '/v1/settings', {});
    await api('GET', '/v1/settings');
    work('yours');
    await api('PATCH', '/v1/settings', {});
    expect(sent.map((h) => h['x-passbook-by'])).toEqual([
      undefined,
      'assistant',
      undefined,
      undefined,
    ]);
    expect(decodeURIComponent(sent[1]!['x-passbook-said']!)).toBe('Rename it to Café');
  });

  it('is cut between two characters, never inside an emoji', async () => {
    setBackendConfigForTests({ url: 'https://long.demo.test', token: 'demo-token' });
    const sent = headersFrom(true);
    await api('GET', '/v1/settings');
    work('acting', `${'a'.repeat(299)}🎉🎉`);
    await api('PATCH', '/v1/settings', {});
    expect(decodeURIComponent(sent[1]!['x-passbook-said']!)).toBe(`${'a'.repeat(299)}🎉`);
  });

  it('is no sentence with a PIN in it, and no card number', async () => {
    setBackendConfigForTests({ url: 'https://card.demo.test', token: 'demo-token' });
    const sent = headersFrom(true);
    await api('GET', '/v1/settings');
    work('acting', 'Add my Target gift card, PIN 48151623');
    await api('PATCH', '/v1/settings', {});
    expect(sent[1]).toMatchObject({ 'x-passbook-by': 'assistant' });
    expect(sent[1]).not.toHaveProperty('x-passbook-said');
    work('acting', 'It was paid with 6006 4912 3456 7890');
    await api('PATCH', '/v1/settings', {});
    expect(decodeURIComponent(sent[2]!['x-passbook-said']!)).toBe('It was paid with •••');
  });

  it('is nothing to an older one, which a browser would refuse', async () => {
    setBackendConfigForTests({ url: 'https://old.demo.test', token: 'demo-token' });
    const sent = headersFrom(false);
    work('acting');
    await api('PATCH', '/v1/settings', {});
    await api('PATCH', '/v1/settings', {});
    expect(sent.every((h) => !('x-passbook-by' in h))).toBe(true);
  });
});
