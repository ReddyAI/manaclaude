import { beforeEach, describe, expect, it } from 'vitest';
import { readAmazon, tellingLabel } from '../src/amazon/run';
import { readChargesPage } from '../src/amazon/charges';
import { readOrderList } from '../src/amazon/orderList';
import { Problem } from '../src/shop';
import { FakeAmazon, type FakeOrder } from './fakes/amazon';
import { short, testRun } from './run';

// Invented orders, numbers and prices.
const lamp: FakeOrder = {
  number: '112-0000001-0000001',
  day: '2026-11-03',
  boxes: [
    [
      { title: 'Desk lamp, warm white', price: 2400 },
      { title: 'AA batteries, 12 pack', price: 799, quantity: 2 },
    ],
  ],
  total: 4326,
  charges: [{ day: '2026-11-05', amount: 4326 }],
};
const twoParcels: FakeOrder = {
  number: '112-0000002-0000002',
  day: '2026-10-28',
  boxes: [
    [{ title: 'Rain jacket', price: 6000 }],
    [
      { title: 'Notebook', price: 900 },
      { title: 'Pens, black', price: 600 },
    ],
  ],
  total: 8100,
  charges: [
    { day: '2026-10-29', amount: 6480 },
    { day: '2026-10-31', amount: 1620 },
  ],
};
/** Charged in two, but the page shows one parcel. */
const oneBoxTwice: FakeOrder = {
  number: '112-0000003-0000003',
  day: '2026-10-20',
  boxes: [
    [
      { title: 'Office chair', price: 15000 },
      { title: 'Floor mat', price: 5000 },
    ],
  ],
  total: 20000,
  charges: [
    { day: '2026-10-21', amount: 5000 },
    { day: '2026-10-24', amount: 15000 },
  ],
};

const problem = (kind: string) => expect.objectContaining({ kind }) as Problem;

let shop: FakeAmazon;
beforeEach(() => {
  shop = new FakeAmazon([lamp, twoParcels, oneBoxTwice]);
});

describe('the list of charges', () => {
  it('sends one entry for every charge, with what was bought', async () => {
    const run = testRun(shop);
    await expect(readAmazon(run)).resolves.toMatchObject({ unread: 0 });
    expect(run.sent.map(short)).toEqual([
      {
        id: '112-0000001-0000001',
        day: '2026-11-03',
        total: 4326,
        charged: ['2026-11-05 4326'],
        items: ['Desk lamp, warm white: 2400', '2 x AA batteries, 12 pack: 1598'],
      },
      {
        id: '112-0000002-0000002/6480',
        day: '2026-10-28',
        total: 6480,
        charged: ['2026-10-29 6480'],
        items: ['Rain jacket: 6000'],
      },
      {
        id: '112-0000002-0000002/1620',
        day: '2026-10-28',
        total: 1620,
        charged: ['2026-10-31 1620'],
        items: ['Notebook: 900', 'Pens, black: 600'],
      },
      {
        id: '112-0000003-0000003/5000',
        day: '2026-10-20',
        total: 5000,
        charged: ['2026-10-21 5000'],
        items: ['Office chair (part): 3750', 'Floor mat (part): 1250'],
      },
      {
        id: '112-0000003-0000003/15000',
        day: '2026-10-20',
        total: 15000,
        charged: ['2026-10-24 15000'],
        items: ['Office chair (part): 11250', 'Floor mat (part): 3750'],
      },
    ]);
  });

  it('gives the same from the list that comes as data', async () => {
    const form = testRun(shop);
    await readAmazon(form);
    shop.chargesAs = 'data';
    shop.perPage = 2;
    const data = testRun(shop);
    await readAmazon(data);
    expect(data.sent).toEqual(form.sent);
    expect(shop.asked.filter((a) => a.includes('get-transactions'))).toHaveLength(2);
  });

  it('goes back page by page and stops at the first day asked for', async () => {
    shop.perPage = 1;
    const run = testRun(shop, { from: '2026-10-29' });
    await readAmazon(run);
    expect(shop.asked.filter((a) => a.endsWith('/transactions'))).toEqual([
      'GET /cpe/yourpayments/transactions',
      'POST /cpe/yourpayments/transactions',
      'POST /cpe/yourpayments/transactions',
      'POST /cpe/yourpayments/transactions',
    ]);
    expect(run.sent.map((o) => o.externalOrderId)).toEqual([
      lamp.number,
      `${twoParcels.number}/6480`,
      `${twoParcels.number}/1620`,
    ]);
    // A pause before every page but the first.
    expect(run.pauses).toBe(shop.asked.length - 1);
  });

  it('leaves out refunds, gift cards, points and charges without an order', async () => {
    shop.orders = [
      {
        ...lamp,
        charges: [
          { day: '2026-11-05', amount: 4326 },
          { day: '2026-11-07', amount: -799 },
          { day: '2026-11-05', amount: 500, method: 'Amazon Gift Card' },
          { day: '2026-11-05', amount: 200, method: 'Rewards points' },
        ],
      },
      { ...lamp, number: '', charges: [{ day: '2026-11-06', amount: 1499, label: 'Prime' }] },
    ];
    const run = testRun(shop);
    await readAmazon(run);
    expect(run.sent.map((o) => o.total)).toEqual([4326]);
  });

  it('reads both orders of a charge that paid for two', async () => {
    const second: FakeOrder = {
      number: '112-0000004-0000004',
      day: '2026-11-04',
      boxes: [[{ title: 'Phone case', price: 1500 }]],
      total: 1620,
      charges: [],
    };
    shop.orders = [
      { ...lamp, charges: [{ day: '2026-11-05', amount: 5946, also: [second.number] }] },
      second,
    ];
    const run = testRun(shop);
    await readAmazon(run);
    expect(run.sent.map(short)).toEqual([
      {
        id: lamp.number,
        day: '2026-11-03',
        total: 5946,
        charged: ['2026-11-05 5946'],
        items: [
          'Desk lamp, warm white: 2400',
          '2 x AA batteries, 12 pack: 1598',
          'Phone case: 1500',
        ],
      },
    ]);
  });

  it('reads a film from its plain page, and names it by its label when the page has nothing', async () => {
    shop.orders = [
      {
        number: 'D01-0000005-0000005',
        day: '2026-11-01',
        digital: true,
        boxes: [[{ title: 'The Long Ferry', price: null }]],
        total: 399,
        charges: [{ day: '2026-11-01', amount: 399, label: 'Prime Video' }],
      },
      {
        number: 'D01-0000006-0000006',
        day: '2026-11-02',
        digital: true,
        boxes: [],
        total: 599,
        charges: [{ day: '2026-11-02', amount: 599, label: 'Prime Video *AB12CD34' }],
      },
    ];
    const run = testRun(shop);
    await readAmazon(run);
    expect(run.sent.map((o) => o.items.map((i) => i.title))).toEqual([
      ['Prime Video'],
      ['The Long Ferry'],
    ]);
    expect(shop.asked).toContain(
      'GET /gp/digital/your-account/order-summary.html?orderID=D01-0000005-0000005',
    );
  });

  it('shares what the page has no price for', async () => {
    shop.orders = [
      {
        ...lamp,
        boxes: [
          [
            { title: 'Bananas', price: null },
            { title: 'Oat milk', price: null },
          ],
        ],
        subtotal: 900,
        total: 1000,
        charges: [{ day: '2026-11-05', amount: 1000 }],
      },
    ];
    const run = testRun(shop);
    await readAmazon(run);
    expect(run.sent[0]!.items.map((i) => i.amount)).toEqual([450, 450]);
  });

  it('asks for nothing twice, but reads an order again when it was charged once more', async () => {
    const run = testRun(shop);
    await readAmazon(run);
    run.again();
    shop.asked.length = 0;
    await readAmazon(run);
    expect(shop.asked).toEqual(['GET /cpe/yourpayments/transactions']);
    expect(run.sent).toEqual([]);

    shop.orders = [
      lamp,
      { ...twoParcels, charges: [...twoParcels.charges, { day: '2026-11-08', amount: 700 }] },
    ];
    await readAmazon(run);
    expect(run.sent.map((o) => o.externalOrderId)).toEqual([
      `${twoParcels.number}/6480`,
      `${twoParcels.number}/1620`,
      `${twoParcels.number}/700`,
    ]);
  });

  it('is fine with a list without charges', () => {
    const doc = new DOMParser().parseFromString(
      "<main>You don't have any transactions</main>",
      'text/html',
    );
    expect(readChargesPage(doc)).toEqual({ charges: [], oldest: null, next: null });
  });
});

describe('when Amazon does something else', () => {
  it('says that the person is signed out', async () => {
    shop.state = 'signed-out';
    await expect(readAmazon(testRun(shop))).rejects.toEqual(problem('signed-out'));
  });

  it('says that Amazon wants to see a person', async () => {
    shop.state = 'robot';
    await expect(readAmazon(testRun(shop))).rejects.toEqual(problem('robot'));
  });

  it('goes on past an order it can’t read, and tries it again next time', async () => {
    shop.orders = [{ ...lamp, unreadable: true }, twoParcels];
    const run = testRun(shop);
    const summary = await readAmazon(run);
    expect(summary.unread).toBe(1);
    expect(summary.evidence).toBeInstanceOf(Document);
    expect(run.sent.map((o) => o.externalOrderId)).toEqual([
      `${twoParcels.number}/6480`,
      `${twoParcels.number}/1620`,
    ]);
    expect(run.keys.some((k) => k.startsWith(lamp.number))).toBe(false);
  });

  it('stops when no page can be read at all', async () => {
    shop.orders = [1, 2, 3, 4, 5, 6].map((n) => ({
      ...lamp,
      number: `112-000001${n}-0000000`,
      unreadable: true,
    }));
    await expect(readAmazon(testRun(shop))).rejects.toEqual(problem('changed'));
    // The list and four orders.
    expect(shop.asked).toHaveLength(5);
  });
});

describe('the order history, when the list of charges can’t be read', () => {
  beforeEach(() => {
    shop.chargesAs = 'unknown';
  });

  it('sends every order with its total, without a charge day', async () => {
    const run = testRun(shop);
    await readAmazon(run);
    expect(run.sent.map(short)).toEqual([
      expect.objectContaining({ id: lamp.number, total: 4326, charged: [] }),
      expect.objectContaining({ id: twoParcels.number, total: 8100, charged: [] }),
      expect.objectContaining({ id: oneBoxTwice.number, total: 20000, charged: [] }),
    ]);
  });

  it('asks for the plain version when the cards come scrambled', async () => {
    shop.scrambled = true;
    const run = testRun(shop);
    await readAmazon(run);
    expect(run.sent).toHaveLength(3);
    expect(shop.asked.filter((a) => a.includes('disableCsd=no-js'))).toHaveLength(1);
  });

  it('reads further pages, both years of a period, and only its days', async () => {
    shop.orders = Array.from({ length: 23 }, (_, n) => ({
      ...lamp,
      number: `112-00001${String(n).padStart(2, '0')}-0000000`,
      day: n < 12 ? `2027-01-${String(12 - n).padStart(2, '0')}` : `2026-12-${String(40 - n)}`,
    }));
    const run = testRun(shop, { from: '2026-12-20', to: '2027-01-12' });
    await readAmazon(run);
    expect(shop.asked.filter((a) => a.includes('/your-orders/'))).toEqual([
      'GET /your-orders/orders?timeFilter=year-2027&page=1&startIndex=0',
      'GET /your-orders/orders?timeFilter=year-2027&page=2&startIndex=10',
      // The next page of 2026 would only have orders from before the period.
      'GET /your-orders/orders?timeFilter=year-2026&page=1&startIndex=0',
    ]);
    expect(run.sent).toHaveLength(21);
    expect(run.sent.map((o) => o.orderedOn).at(-1)).toBe('2026-12-20');
  });

  it('leaves out cancelled orders and ones a gift card paid for', async () => {
    shop.orders = [
      { ...lamp, boxes: [], cancelled: true },
      { ...twoParcels, total: 0 },
    ];
    const run = testRun(shop);
    await expect(readAmazon(run)).resolves.toMatchObject({ unread: 0 });
    expect(run.sent).toEqual([]);
    expect(run.keys).toEqual([lamp.number]);
  });

  it('gives up with the page when the history can’t be read either', () => {
    const doc = new DOMParser().parseFromString('<main>Nothing here</main>', 'text/html');
    expect(() => readOrderList(doc)).toThrow(problem('changed'));
  });
});

it('knows which labels only name the shop', () => {
  for (const l of ['AMZN Mktp US', 'Amazon.com', 'AMAZON RETA* AB1CD', 'Amazon Marketplace', null])
    expect(tellingLabel(l)).toBeNull();
  expect(tellingLabel('Prime Video *AB12CD34')).toBe('Prime Video');
  expect(tellingLabel('Whole Foods Market')).toBe('Whole Foods Market');
  expect(tellingLabel('Amazon Prime')).toBe('Amazon Prime');
});
