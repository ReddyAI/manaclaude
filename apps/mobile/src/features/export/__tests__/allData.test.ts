import type { Order, Pass } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { strFromU8, unzipSync } from 'fflate';
import { fakeBackend, json } from '../../../data/backend/__tests__/helpers';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { resetBackendForTests } from '../../../data/backend/sync';
import { currentNetWorth } from '../../../data/metrics';
import { goLive } from '../../transactions/__tests__/live';
import { resetFinance } from '../../transactions/__tests__/helpers';
import { makeAllData, type AllData } from '../exportAll';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const NOW = new Date('2026-11-05T12:00:00Z');
const base = createSampleData({ today: '2026-11-05' });

const card: Pass = {
  id: 'pass_books',
  kind: 'gift_card',
  name: 'Corner Books, birthday',
  merchant: 'Corner Books',
  currency: 'USD',
  startingBalance: 50_00,
  entries: [{ id: 'e1', date: '2026-10-02', amount: -12_50, note: null }],
  code: '0042001234567',
  codeFormat: 'code128',
  sealedPin: `1.0a1b2c3d.${'Qk9P'.repeat(20)}`,
  expiresOn: '2027-03-01',
  notes: null,
  archived: false,
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-02T10:00:00Z',
};
const order = (n: number): Order => ({
  id: `ord_${n}`,
  source: 'amazon',
  externalOrderId: `111-000000${n}`,
  orderedOn: '2026-10-20',
  total: 30_00,
  currency: 'USD',
  items: [
    { title: 'Desk lamp, white', quantity: 1, amount: 20_00 },
    { title: '=HYPERLINK("x")', quantity: 2, amount: 10_00 },
  ],
  shipments: [],
  matchedTransactionId: null,
  status: 'unmatched',
  createdAt: '2026-10-20T10:00:00Z',
  updatedAt: '2026-10-20T10:00:00Z',
});
const COUNTS = { matched: 0, ambiguous: 0, unmatched: 2, dismissed: 0, applied: 0 };

const unpack = (made: AllData): Record<string, string> =>
  Object.fromEntries(
    Object.entries(unzipSync(made.file.content as Uint8Array)).map(([name, bytes]) => [
      name,
      strFromU8(bytes),
    ]),
  );

/** A spreadsheet's rows by the names of their columns. */
function rowsOf(text: string): Record<string, string>[] {
  const table: string[][] = [[]];
  // A quoted cell may hold commas, new lines and doubled quotes.
  for (const [, quoted, plain, end] of text
    .replace('\uFEFF', '')
    .matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/g)) {
    table.at(-1)!.push(quoted?.replaceAll('""', '"') ?? plain ?? '');
    if (end === '\r\n') table.push([]);
  }
  const [header, ...rows] = table.slice(0, -1);
  return rows.map((r) => {
    expect(r).toHaveLength(header!.length);
    return Object.fromEntries(header!.map((h, i) => [h, r[i]!]));
  });
}

afterEach(() => {
  setBackendConfigForTests({ url: '', token: '' });
  resetBackendForTests();
  resetFinance();
});

describe('everything in one file', () => {
  it('has a spreadsheet for each kind of thing, and says what is in it', async () => {
    resetFinance();
    const made = await makeAllData('USD', NOW);
    expect(made.file.name).toBe('passbook-sample-2026-11-05.zip');
    expect(made).toMatchObject({ missing: [], stale: false });
    const files = unpack(made);
    expect(files['README.txt']).toContain('This is the made-up sample data');
    // Nothing of these in the sample, so there is no empty spreadsheet for them.
    expect(files['order-items.csv']).toBeUndefined();
    expect(files['gift-cards.csv']).toBeUndefined();

    const all = JSON.parse(files['everything.json']!) as typeof base & { sample: boolean };
    expect(all.sample).toBe(true);
    const counts: Record<string, number> = {
      transactions: all.transactions.filter((t) => !t.isSplitParent).length,
      accounts: all.accounts.length,
      balances: all.balanceHistory.length,
      budgets: all.budgets.length,
      bills: all.recurring.length,
      goals: all.goals.length,
      holdings: all.holdings.length,
      lots: all.taxLots.length,
      trades: all.activities.length,
      'receipt-items': all.receipts.reduce((n, r) => n + r.lineItems.length, 0),
    };
    for (const [name, count] of Object.entries(counts)) {
      expect(rowsOf(files[`${name}.csv`]!)).toHaveLength(count);
      expect(files['README.txt']).toContain(
        `${name}.csv (${count.toLocaleString('en-US')} ${count === 1 ? 'row' : 'rows'})`,
      );
    }
    expect(Object.keys(files).sort()).toEqual(
      ['README.txt', 'everything.json', ...Object.keys(counts).map((n) => `${n}.csv`)].sort(),
    );
  });

  it('writes a debt as less than nothing, so the balances add up to net worth', async () => {
    resetFinance();
    const files = unpack(await makeAllData('USD', NOW));
    const all = JSON.parse(files['everything.json']!) as typeof base;
    const usd = rowsOf(files['accounts.csv']!)
      .filter((r) => r.Currency === 'USD' && r['Counted in net worth'] === 'yes')
      .reduce((sum, r) => sum + Math.round(Number(r.Balance) * 100), 0);
    const accounts = all.accounts.filter((a) => a.currency === 'USD');
    expect(usd).toBe(currentNetWorth({ ...all, accounts }, 'USD').netWorth);
    const visa = rowsOf(files['balances.csv']!).filter((r) => r.Account === 'Cashback Visa');
    expect(visa.length).toBeGreaterThan(0);
    expect(visa.every((r) => Number(r.Balance) <= 0)).toBe(true);
  });

  it('asks the backend for all orders and gift cards', async () => {
    const backend = await goLive(base, {
      'GET /v1/passes': () => json(200, { passes: [card] }),
      'GET /v1/orders': (call) =>
        json(200, {
          orders: [order(call.search.includes('page2') ? 2 : 1)],
          counts: COUNTS,
          nextCursor: call.search.includes('page2') ? null : 'page2',
        }),
    });
    const made = await makeAllData('USD', NOW);
    expect(made.file.name).toBe('passbook-2026-11-05.zip');
    expect(backend.calls.filter((c) => c.path === '/v1/orders')).toHaveLength(2);
    const files = unpack(made);
    expect(files['README.txt']).not.toContain('sample data');
    // A gift card's PIN is in none of the files, not even sealed.
    expect(Object.values(files).join()).not.toMatch(/Qk9P|sealedPin/);
    expect(rowsOf(files['gift-cards.csv']!)).toEqual([
      expect.objectContaining({
        Name: 'Corner Books, birthday',
        Kind: 'Gift card',
        Left: '37.50',
        Code: '0042001234567',
        Barcode: 'Barcode',
        'Runs out': '2027-03-01',
      }),
    ]);
    const items = rowsOf(files['order-items.csv']!);
    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({ Shop: 'Amazon', Item: 'Desk lamp, white', Amount: '20.00' });
    // A shop's text never runs as a formula.
    expect(items[1]!.Item).toBe('\'=HYPERLINK("x")');
  });

  it("says what is missing when the backend can't be reached, and what an old one never had", async () => {
    await goLive(base);
    fakeBackend({
      'GET /v1/passes': () => json(404, { error: 'not_found', message: '' }),
      'GET /v1/orders': () => json(503, { error: 'unavailable', message: '' }),
    });
    const made = await makeAllData('USD', NOW);
    expect(made).toMatchObject({ missing: ['online orders'], stale: true });
    expect(unpack(made)['README.txt']).toContain(
      "Missing, because the backend couldn't be reached: online orders.",
    );
  });
});
