import { beforeEach, describe, expect, it } from 'vitest';
import { cents, plainName } from '../src/target/read';
import { readTarget } from '../src/target/run';
import { Problem } from '../src/shop';
import { FAKE_KEY, FakeTarget, type FakeOnlineOrder, type FakeReceipt } from './fakes/target';
import { short, testRun } from './run';

// Invented orders, numbers and prices.
const online: FakeOnlineOrder = {
  number: '912000001',
  at: '2026-11-02T16:05:00Z',
  total: 9000,
  invoices: [
    {
      id: '6201',
      at: '2026-11-03T09:00:00Z',
      amount: 6480,
      lines: [
        { name: 'Women&#39;s Rain Boots &#38; Socks', quantity: 1, amount: 6480 },
        { name: 'Free gift', quantity: 1, amount: 0 },
      ],
    },
    {
      id: '6202',
      at: '2026-11-05T09:00:00Z',
      amount: 2520,
      lines: [{ name: 'Laundry Detergent', quantity: 2, amount: 2520 }],
    },
  ],
};
const receipt: FakeReceipt = {
  id: '6307-1101-0045-1234-5',
  at: '2026-11-01T19:34:00-05:00',
  payments: [{ payment_type: 'CREDITCARD', payment_sub_type: 'VISA', amount: '18.36' }],
  lines: [
    { name: 'Good &#38; Gather&#8482; Eggs', quantity: 2, price: '4.00' },
    { name: 'Dish soap', quantity: 1, price: '9.00' },
    { name: 'PAPER_BAG', quantity: 1, price: '0.05' },
  ],
};

const problem = (kind: string) => expect.objectContaining({ kind }) as Problem;
const target = { from: '2026-10-10', to: '2026-11-09', apiKey: FAKE_KEY };

let shop: FakeTarget;
beforeEach(() => {
  shop = new FakeTarget([online], [receipt]);
});

describe('reading Target', () => {
  it('sends one entry for every package and every receipt', async () => {
    const run = testRun(shop, target);
    await expect(readTarget(run)).resolves.toEqual({ unread: 0, evidence: null });
    expect(run.sent.map(short)).toEqual([
      {
        id: '912000001/6201',
        day: '2026-11-02',
        total: 6480,
        charged: ['2026-11-03 6480'],
        items: ["Women's Rain Boots & Socks: 6480"],
      },
      {
        id: '912000001/6202',
        day: '2026-11-02',
        total: 2520,
        charged: ['2026-11-05 2520'],
        items: ['2 x Laundry Detergent: 2520'],
      },
      {
        id: receipt.id,
        day: '2026-11-01',
        total: 1836,
        charged: ['2026-11-01 1836'],
        items: ['2 x Good & Gather Eggs: 800', 'Dish soap: 900', 'Paper bag: 5'],
      },
    ]);
    expect(run.keys).toEqual(['912000001/6201', '912000001/6202', '912000001', receipt.id]);
  });

  it('waits between any two requests', async () => {
    const run = testRun(shop, target);
    await readTarget(run);
    expect(run.pauses).toBe(shop.asked.length - 1);
  });

  it('asks only for the lists when everything is known', async () => {
    const run = testRun(shop, target);
    await readTarget(run);
    run.again();
    shop.asked.length = 0;
    await readTarget(run);
    expect(shop.asked).toHaveLength(2);
    expect(run.sent).toEqual([]);
  });

  it('comes back for what was not charged yet', async () => {
    shop.online = [{ ...online, invoices: online.invoices!.slice(0, 1) }];
    const run = testRun(shop, target);
    await readTarget(run);
    expect(run.keys).not.toContain(online.number);
    run.again();
    shop.online = [online];
    await readTarget(run);
    expect(run.sent.map((o) => o.externalOrderId)).toEqual(['912000001/6202']);
    expect(run.keys).toContain(online.number);
  });

  it('knows an order that has no charge yet', async () => {
    shop.online = [{ ...online, invoices: null }];
    shop.receipts = [];
    const run = testRun(shop, target);
    await expect(readTarget(run)).resolves.toMatchObject({ unread: 0 });
    expect(run.sent).toEqual([]);
    expect(run.keys).toEqual([]);
  });

  it('lets an old order rest, though its invoices don’t add up to its total', async () => {
    shop.online = [{ ...online, at: '2026-09-01T12:00:00Z', total: 12000 }];
    const run = testRun(shop, { ...target, from: '2026-09-01' });
    await readTarget(run);
    expect(run.keys).toContain(online.number);
  });

  it('splits a receipt paid with two cards', async () => {
    shop.online = [];
    shop.receipts = [
      {
        ...receipt,
        payments: [
          { payment_type: 'CREDITCARD', payment_sub_type: 'VISA', amount: '12.00' },
          { payment_type: 'GIFTCARD', amount: '2.36' },
          { payment_type: 'DEBIT', amount: '4.00' },
        ],
      },
    ];
    const run = testRun(shop, target);
    await readTarget(run);
    expect(run.sent.map(short)).toEqual([
      {
        id: `${receipt.id}/1`,
        day: '2026-11-01',
        total: 1200,
        charged: ['2026-11-01 1200'],
        items: [
          '2 x Good & Gather Eggs (part): 600',
          'Dish soap (part): 675',
          'Paper bag (part): 4',
        ],
      },
      {
        id: `${receipt.id}/2`,
        day: '2026-11-01',
        total: 400,
        charged: ['2026-11-01 400'],
        items: [
          '2 x Good & Gather Eggs (part): 200',
          'Dish soap (part): 225',
          'Paper bag (part): 1',
        ],
      },
    ]);
  });

  it('leaves out returns, refunds and what no card paid, but remembers it', async () => {
    shop.online = [
      {
        ...online,
        total: 6480,
        invoices: [online.invoices![0]!, { ...online.invoices![1]!, type: 'RETURN' }],
      },
    ];
    shop.receipts = [
      { ...receipt, id: 'back', type: 'Return' },
      {
        ...receipt,
        id: 'cash',
        payments: [
          { payment_type: 'CASH', amount: '18.36' },
          { payment_type: 'OTHER', payment_sub_type: 'MANUFACTURERCOUPON', amount: '1.00' },
        ],
      },
    ];
    const run = testRun(shop, target);
    await readTarget(run);
    expect(run.sent.map((o) => o.externalOrderId)).toEqual(['912000001/6201']);
    expect(run.keys).toEqual(['912000001/6201', '912000001', 'cash']);
  });

  it('goes back page by page and stops at orders from before', async () => {
    shop.perPage = 2;
    shop.online = [];
    shop.receipts = Array.from({ length: 9 }, (_, n) => ({
      ...receipt,
      id: `r${n}`,
      at: `2026-10-${28 - 4 * n > 9 ? 28 - 4 * n : `0${Math.max(1, 28 - 4 * n)}`}T12:00:00-05:00`,
    }));
    const run = testRun(shop, target);
    await readTarget(run);
    expect(run.sent.map((o) => o.orderedOn)).toEqual([
      '2026-10-28',
      '2026-10-24',
      '2026-10-20',
      '2026-10-16',
      '2026-10-12',
    ]);
    expect(shop.asked.filter((a) => a.includes('=STORE'))).toHaveLength(3);
  });
});

describe('when Target does something else', () => {
  it.each([
    ['signed-out', 'signed-out'],
    ['robot', 'robot'],
    ['busy', 'robot'],
  ] as const)('%s ends the run', async (state, kind) => {
    shop.state = state;
    await expect(readTarget(testRun(shop, target))).rejects.toEqual(problem(kind));
    expect(shop.asked).toHaveLength(1);
  });

  it('goes on past one odd receipt', async () => {
    shop.unreadable = /store_order_details/;
    const run = testRun(shop, target);
    const summary = await readTarget(run);
    expect(summary).toEqual({ unread: 1, evidence: { moved: true } });
    expect(run.sent).toHaveLength(2);
    expect(run.keys).not.toContain(receipt.id);
  });

  it('stops when the lists look different', async () => {
    shop.unreadable = /history/;
    await expect(readTarget(testRun(shop, target))).rejects.toEqual(problem('changed'));
  });

  it('stops when no order can be read at all', async () => {
    shop.unreadable = /invoices/;
    shop.online = [1, 2, 3, 4, 5, 6].map((n) => ({ ...online, number: `91200001${n}` }));
    await expect(readTarget(testRun(shop, target))).rejects.toEqual(problem('changed'));
    expect(shop.asked).toHaveLength(6);
  });
});

it('reads Target’s amounts and names', () => {
  expect(cents('4.35')).toBe(435);
  expect(cents(19.99)).toBe(1999);
  expect(cents('')).toBe(0);
  expect(cents(null)).toBe(0);
  expect(plainName('A&#38;B&#8482; &amp; C&#174;')).toBe('A&B & C');
  // Nothing in a name is run.
  expect(plainName('<img src=x onerror=alert(1)>Cup')).toBe('Cup');
});
