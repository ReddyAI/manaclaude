import { beforeEach, describe, expect, it } from 'vitest';
import {
  looksLikeAmazon,
  looksLikeShop,
  orderCandidates,
  orderSplitLines,
  orderWindow,
  type Order,
  type OrderApplyResponse,
  type OrderImportItem,
  type OrderImportResponse,
  type OrderKeyCreateResponse,
  type OrderSource,
  type OrdersResponse,
  type Transaction,
} from '@manaclaude/shared';
import { merchantKey } from '../src/ai/merchant';
import { insertStatement, selectAll } from '../src/db/table';
import { merchantsTable, ordersTable } from '../src/db/tables';
import { runCategorization } from '../src/ai/jobs/categorize';
import { runRules } from '../src/services/rules';
import { fakeAi } from './fakes';
import { addAccount, addTxn, allTxns, freshDb, testEnv } from './helpers';
import { client } from './worker';

/** Shop orders sent in, matched to charges and split by item. Invented data only. */

const db = testEnv.DB;
beforeEach(freshDb);

const order = (patch: Partial<OrderImportItem> = {}): OrderImportItem => ({
  externalOrderId: '111-0000001-0000001',
  orderedOn: '2026-11-03',
  total: 4_299,
  currency: 'USD',
  items: [
    { title: 'Invented desk lamp', quantity: 1, amount: 2_500 },
    { title: 'Invented cable pack', quantity: 2, amount: 1_400 },
  ],
  ...patch,
});

async function importOrders(orders: OrderImportItem[], source: OrderSource = 'amazon') {
  return client().api<OrderImportResponse>('POST', '/v1/orders/import', { source, orders });
}

async function stored(): Promise<Order[]> {
  return selectAll(db, ordersTable, '', [], 'ordered_on, id');
}

describe('order matching rules', () => {
  const txn = (patch: Partial<Transaction>): Transaction =>
    ({
      id: 'txn_x',
      accountId: 'acc_card',
      date: '2026-11-04',
      amount: -4_299,
      currency: 'USD',
      name: 'Amazon',
      rawName: 'AMZN Mktp US*AB12CD',
      merchantId: null,
      splitParentId: null,
      ...patch,
    }) as Transaction;
  const o = { orderedOn: '2026-11-03', total: 4_299, currency: 'USD', shipments: [] };

  it('knows Amazon bank text', () => {
    for (const s of ['AMAZON MKTPL*XY', 'AMZN Mktp US', 'Amazon.com', 'AMZ*Invented', 'amz *x'])
      expect(looksLikeAmazon(s)).toBe(true);
    for (const s of ['Invented Grocer', 'AMAZE CAFE', null]) expect(looksLikeAmazon(s)).toBe(false);
  });

  it('takes exact amounts, from the order day to seven days after, outflows only', () => {
    expect(orderCandidates(o, [txn({})])).toHaveLength(1);
    expect(orderCandidates(o, [txn({ date: '2026-11-03' })])).toHaveLength(1);
    expect(orderCandidates(o, [txn({ date: '2026-11-10' })])).toHaveLength(1);
    expect(orderCandidates(o, [txn({ date: '2026-11-11' })])).toHaveLength(0);
    expect(orderCandidates(o, [txn({ date: '2026-11-02' })])).toHaveLength(0);
    expect(orderCandidates(o, [txn({ amount: 4_299 })])).toHaveLength(0);
    expect(orderCandidates(o, [txn({ amount: -4_298 })])).toHaveLength(0);
    expect(orderCandidates(o, [txn({ currency: 'INR' })])).toHaveLength(0);
    expect(orderCandidates(o, [txn({ splitParentId: 'txn_p' })])).toHaveLength(0);
    expect(orderCandidates(o, [txn({ name: 'Invented Grocer', rawName: 'GROCER' })])).toEqual([]);
  });

  it('takes one shipment charge, a merchant named Amazon, and skips taken charges', () => {
    const shipped = { ...o, shipments: [{ chargedOn: '2026-11-04', amount: 1_999 }] };
    expect(orderCandidates(shipped, [txn({ amount: -1_999 })])).toHaveLength(1);
    const plain = txn({ name: 'Online purchase', rawName: 'POS 1234', merchantId: 'mer_a' });
    expect(orderCandidates(o, [plain])).toHaveLength(0);
    expect(
      orderCandidates(o, [plain], { merchants: new Map([['mer_a', { name: 'Amazon' }]]) }),
    ).toHaveLength(1);
    expect(orderCandidates(o, [txn({})], { taken: new Set(['txn_x']) })).toHaveLength(0);
  });

  it('follows the day the shop says it charged, weeks after the order too', () => {
    const later = {
      ...o,
      total: 2_582,
      shipments: [{ chargedOn: '2026-11-20', amount: 2_582 }],
    };
    const charge = (date: string) => orderCandidates(later, [txn({ amount: -2_582, date })]);
    expect(charge('2026-11-18')).toHaveLength(1);
    expect(charge('2026-11-27')).toHaveLength(1);
    expect(charge('2026-11-28')).toHaveLength(0);
    // Not between the first week and the shop's day.
    expect(charge('2026-11-14')).toHaveLength(0);
    expect(orderWindow(later)).toEqual({ from: '2026-11-03', to: '2026-11-27' });
  });

  it('knows each shop by its own bank text', () => {
    expect(looksLikeShop('target', 'TARGET        00012345')).toBe(true);
    expect(looksLikeShop('target', 'Target.com  * 800-591-3869')).toBe(true);
    expect(looksLikeShop('target', 'TARGETED ADS LLC')).toBe(false);
    expect(looksLikeShop('amazon', 'Prime Video *IN1VENTED')).toBe(true);
    const atTarget = txn({ name: 'Target', rawName: 'TARGET T-1234' });
    expect(orderCandidates({ ...o, source: 'target' }, [atTarget])).toHaveLength(1);
    expect(orderCandidates({ ...o, source: 'amazon' }, [atTarget])).toHaveLength(0);
    expect(orderCandidates({ ...o, source: 'target' }, [txn({})])).toHaveLength(0);
  });

  it('spreads tax and shipping in proportion, the remainder on the largest item', () => {
    const items = [
      { title: 'A', quantity: 1, amount: 1_000 },
      { title: 'B', quantity: 3, amount: 2_000 },
    ];
    const lines = orderSplitLines(items, 3_301, 'cat_shopping');
    expect(lines.map((l) => l.amount)).toEqual([-1_100, -2_201]);
    expect(lines[1]).toMatchObject({ name: 'B (x3)', notes: 'B (x3)', categoryId: 'cat_shopping' });
    // A discount works the same way, and a free item is left out.
    const less = orderSplitLines(
      [...items, { title: 'Free', quantity: 1, amount: 0 }],
      2_700,
      null,
    );
    expect(less.map((l) => l.amount)).toEqual([-900, -1_800]);
  });
});

describe('POST /v1/orders/import', () => {
  it('saves new orders, matches them, and a repeat updates without duplicating', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const charge = await addTxn(card, {
      date: '2026-11-04',
      amount: -4_299,
      rawName: 'AMZN Mktp US*IN1VENTED',
    });
    const first = await importOrders([
      order(),
      order({ externalOrderId: '111-0000002-0000002', total: 999, orderedOn: '2026-11-05' }),
    ]);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      new: 2,
      updated: 0,
      unchanged: 0,
      matched: 1,
      ambiguous: 0,
      unmatched: 1,
    });
    let rows = await stored();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: 'matched', matchedTransactionId: charge.id });

    const again = await importOrders([
      order({ items: [{ title: 'Invented desk lamp', quantity: 1, amount: 4_299 }] }),
      order({ externalOrderId: '111-0000002-0000002', total: 999, orderedOn: '2026-11-05' }),
    ]);
    expect(again.body).toEqual({
      new: 0,
      updated: 1,
      unchanged: 1,
      matched: 1,
      ambiguous: 0,
      unmatched: 1,
    });
    rows = await stored();
    expect(rows).toHaveLength(2);
    expect(rows[0]!.items).toHaveLength(1);
    expect(rows[0]!.matchedTransactionId).toBe(charge.id);
  });

  it('marks an order with two fitting charges ambiguous, and a later sync can match a waiting order', async () => {
    const card = await addAccount({ type: 'credit_card' });
    await addTxn(card, { date: '2026-11-04', amount: -4_299, rawName: 'AMAZON.COM*A1' });
    await addTxn(card, { date: '2026-11-06', amount: -4_299, rawName: 'AMAZON.COM*B2' });
    const res = await importOrders([
      order(),
      order({ externalOrderId: '111-0000003-0000003', total: 1_234 }),
    ]);
    expect(res.body).toMatchObject({ ambiguous: 1, unmatched: 1 });
    await addTxn(card, { date: '2026-11-05', amount: -1_234, rawName: 'Amazon.com' });
    const list = await client().api<OrdersResponse>('GET', '/v1/orders');
    expect(list.body.counts.unmatched).toBe(1);
    // The next import matches it.
    const next = await importOrders([]);
    expect(next.status).toBe(200);
    expect((await stored()).map((o) => o.status).sort()).toEqual(['ambiguous', 'matched']);
  });

  it('never changes an applied or dismissed order', async () => {
    await importOrders([order()]);
    const [o] = await stored();
    await client().api('POST', `/v1/orders/${o!.id}/dismiss`);
    const res = await importOrders([order({ total: 5_000 })]);
    expect(res.body).toMatchObject({ new: 0, updated: 0, unchanged: 1 });
    expect((await stored())[0]).toMatchObject({ status: 'dismissed', total: 4_299 });
  });

  it.each([
    ['a missing order number', order({ externalOrderId: ' ' })],
    ['an impossible date', order({ orderedOn: '2026-02-30' })],
    ['a fractional total', order({ total: 12.5 })],
    ['a zero total', order({ total: 0 })],
    ['a lower-case currency', order({ currency: 'usd' })],
    ['no items', order({ items: [] })],
    ['an extra field', { ...order(), card: '4111' }],
  ])('refuses %s and saves nothing', async (_what, bad) => {
    const res = await importOrders([bad as OrderImportItem]);
    expect(res.status).toBe(400);
    expect(await stored()).toEqual([]);
  });

  it('refuses more than 2000 orders and a shop it does not know', async () => {
    const many = Array.from({ length: 2001 }, (_, i) =>
      order({ externalOrderId: `111-${String(i).padStart(7, '0')}-0000001` }),
    );
    expect((await importOrders(many)).status).toBe(400);
    const other = await client().api('POST', '/v1/orders/import', {
      source: 'invented-shop',
      orders: [order()],
    });
    expect(other.status).toBe(400);
  });

  it('needs the app token', async () => {
    const res = await client().api('GET', '/v1/orders', undefined, 'wrong');
    expect(res.status).toBe(401);
  });
});

describe('listing, matching by hand, dismissing and splitting', () => {
  it('lists newest first with a status filter, counts and pages', async () => {
    await importOrders([
      order({ externalOrderId: 'A-1', orderedOn: '2026-10-01' }),
      order({ externalOrderId: 'A-2', orderedOn: '2026-10-03' }),
      order({ externalOrderId: 'A-3', orderedOn: '2026-10-02' }),
    ]);
    const api = client().api;
    const page = await api<OrdersResponse>('GET', '/v1/orders?limit=2');
    expect(page.body.orders.map((o) => o.externalOrderId)).toEqual(['A-2', 'A-3']);
    expect(page.body.counts).toEqual({
      matched: 0,
      ambiguous: 0,
      unmatched: 3,
      dismissed: 0,
      applied: 0,
    });
    const next = await api<OrdersResponse>(
      'GET',
      `/v1/orders?limit=2&cursor=${page.body.nextCursor}`,
    );
    expect(next.body.orders.map((o) => o.externalOrderId)).toEqual(['A-1']);
    expect(next.body.nextCursor).toBeNull();
    expect((await api('GET', '/v1/orders?status=matched')).body).toMatchObject({ orders: [] });
    expect((await api('GET', '/v1/orders?status=nope')).status).toBe(400);
    expect((await api('GET', '/v1/orders?cursor=bad!')).status).toBe(400);
  });

  it('matches an ambiguous order by hand, splits it by item, and undoing the split matches it again', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const a = await addTxn(card, {
      date: '2026-11-04',
      amount: -4_299,
      rawName: 'AMAZON.COM*A1',
      categoryId: 'cat_shopping',
    });
    await addTxn(card, { date: '2026-11-05', amount: -4_299, rawName: 'AMAZON.COM*B2' });
    await importOrders([order()]);
    const [o] = await stored();
    expect(o!.status).toBe('ambiguous');
    const api = client().api;
    expect((await api('POST', `/v1/orders/${o!.id}/apply`)).status).toBe(400);
    const matched = await api<{ order: Order }>('POST', `/v1/orders/${o!.id}/match`, {
      transactionId: a.id,
    });
    expect(matched.body.order).toMatchObject({ status: 'matched', matchedTransactionId: a.id });

    const applied = await api<OrderApplyResponse>('POST', `/v1/orders/${o!.id}/apply`);
    expect(applied.status).toBe(200);
    expect(applied.body.order.status).toBe('applied');
    expect(applied.body.children.map((c) => [c.amount, c.notes, c.categoryId])).toEqual([
      [-2_756, 'Invented desk lamp', 'cat_shopping'],
      [-1_543, 'Invented cable pack (x2)', 'cat_shopping'],
    ]);
    expect((await allTxns()).filter((t) => t.splitParentId === a.id)).toHaveLength(2);

    const twice = await api<{ error: string }>('POST', `/v1/orders/${o!.id}/apply`);
    expect(twice.status).toBe(409);

    await api('DELETE', `/v1/transactions/${a.id}/split`);
    const list = await api<OrdersResponse>('GET', '/v1/orders');
    expect(list.body.orders[0]).toMatchObject({ status: 'matched', matchedTransactionId: a.id });
    // And it can be split again.
    expect((await api('POST', `/v1/orders/${o!.id}/apply`)).status).toBe(200);
  });

  it('answers 409 when the charge is already split some other way', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const a = await addTxn(card, { date: '2026-11-04', amount: -4_299, rawName: 'Amazon.com' });
    await importOrders([order()]);
    const api = client().api;
    await api('POST', `/v1/transactions/${a.id}/split`, {
      idempotencyKey: 'by-hand',
      lines: [
        { amount: -2_000, categoryId: null },
        { amount: -2_299, categoryId: null },
      ],
    });
    const [o] = await stored();
    const res = await api<{ message: string }>('POST', `/v1/orders/${o!.id}/apply`);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already split/);
  });

  it('splits one shipment charge over the items in that shipment', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const ship = await addTxn(card, {
      date: '2026-11-06',
      amount: -1_620,
      rawName: 'AMZN Mktp US',
    });
    await importOrders([
      order({
        total: 5_000,
        items: [
          { title: 'Invented mug', quantity: 1, amount: 3_400, shippedOn: '2026-11-04' },
          { title: 'Invented pen', quantity: 1, amount: 500, shippedOn: '2026-11-06' },
          { title: 'Invented pad', quantity: 1, amount: 1_000, shippedOn: '2026-11-06' },
        ],
        shipments: [
          { chargedOn: '2026-11-04', amount: 3_380 },
          { chargedOn: '2026-11-06', amount: 1_620 },
        ],
      }),
    ]);
    const [o] = await stored();
    expect(o).toMatchObject({ status: 'matched', matchedTransactionId: ship.id });
    const res = await client().api<OrderApplyResponse>('POST', `/v1/orders/${o!.id}/apply`);
    expect(res.body.children.map((c) => [c.name, c.amount])).toEqual([
      ['Invented pen', -540],
      ['Invented pad', -1_080],
    ]);
  });

  it('refuses a charge another order holds, and dismissing frees it', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const a = await addTxn(card, { date: '2026-11-04', amount: -4_299, rawName: 'Amazon.com' });
    await importOrders([order(), order({ externalOrderId: 'B-2', total: 777 })]);
    const rows = await stored();
    const held = rows.find((r) => r.status === 'matched')!;
    const other = rows.find((r) => r.status === 'unmatched')!;
    const api = client().api;
    const taken = await api('POST', `/v1/orders/${other.id}/match`, { transactionId: a.id });
    expect(taken.status).toBe(409);
    const dismissed = await api<{ order: Order }>('POST', `/v1/orders/${held.id}/dismiss`);
    expect(dismissed.body.order).toMatchObject({ status: 'dismissed', matchedTransactionId: null });
    expect(
      (await api('POST', `/v1/orders/${other.id}/match`, { transactionId: a.id })).status,
    ).toBe(200);
    expect((await api('POST', '/v1/orders/ord_missing/dismiss')).status).toBe(404);
  });

  it('puts an order back to waiting when its charge is deleted', async () => {
    const cash = await addAccount({ type: 'cash' });
    const a = await addTxn(cash, { date: '2026-11-04', amount: -4_299, rawName: 'Amazon.com' });
    await importOrders([order()]);
    await db.prepare('DELETE FROM transactions WHERE id = ?').bind(a.id).run();
    const list = await client().api<OrdersResponse>('GET', '/v1/orders');
    expect(list.body.orders[0]).toMatchObject({ status: 'unmatched', matchedTransactionId: null });
  });

  it('counts a merchant cleaned up as Amazon', async () => {
    await insertStatement(db, merchantsTable, {
      id: 'mer_amazon',
      name: 'Amazon',
      defaultCategoryId: null,
      aliases: [],
    }).run();
    const card = await addAccount({ type: 'credit_card' });
    await addTxn(card, {
      date: '2026-11-04',
      amount: -4_299,
      rawName: 'POS PURCHASE 0001',
      merchantId: 'mer_amazon',
    });
    expect((await importOrders([order()])).body).toMatchObject({ matched: 1 });
  });
});

describe('order history review', () => {
  it('leaves competing orders for review and protects a manual choice', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const charge = await addTxn(card, { date: '2026-11-05', amount: -4299, rawName: 'Amazon.com' });
    const batch = [order(), order({ externalOrderId: 'B', orderedOn: '2026-11-04' })];
    expect((await importOrders(batch)).body).toMatchObject({ ambiguous: 2, matched: 0 });
    const [first, second] = await stored();
    const api = client().api;
    const path = '/v1/orders/' + second!.id;
    expect((await api('POST', path + '/match', { transactionId: charge.id })).status).toBe(200);
    expect((await importOrders(batch)).body).toMatchObject({ matched: 1, unmatched: 1 });
    expect((await api('DELETE', path)).status).toBe(409);
    expect((await api('POST', path + '/dismiss')).status).toBe(200);
    expect((await api('DELETE', path)).status).toBe(200);
    expect((await api('DELETE', path)).status).toBe(200);
    await importOrders([]);
    expect(await stored()).toMatchObject([{ id: first!.id, matchedTransactionId: charge.id }]);
  });

  it('searches titles and order numbers literally with inclusive dates and scoped counts', async () => {
    await importOrders([
      order({ externalOrderId: 'A%1' }),
      order({
        externalOrderId: 'B',
        orderedOn: '2026-11-04',
        items: [{ title: 'Save 5% today', amount: 4299, quantity: 1 }],
      }),
      order({ externalOrderId: 'C%3', orderedOn: '2026-11-05' }),
    ]);
    const api = client().api;
    const url = '/v1/orders?from=2026-11-03&to=2026-11-04&search=%25&limit=1';
    const page = await api<OrdersResponse>('GET', url);
    expect(page.body.counts.unmatched).toBe(2);
    expect(page.body.orders[0]?.externalOrderId).toBe('B');
    const next = await api<OrdersResponse>('GET', url + '&cursor=' + page.body.nextCursor);
    expect(next.body.orders[0]?.externalOrderId).toBe('A%1');
    expect((await api('GET', '/v1/orders?search=DESK&status=matched')).body).toMatchObject({
      orders: [],
      counts: { unmatched: 2 },
    });
    for (const query of [
      'from=2026-02-29',
      'from=2026-05-01&to=2026-04-30',
      'search=' + 'x'.repeat(501),
    ])
      expect((await api('GET', '/v1/orders?' + query)).status).toBe(400);
  });
});

it('gives the order behind one charge', async () => {
  const card = await addAccount({ type: 'credit_card' });
  const a = await addTxn(card, { date: '2026-11-04', amount: -4_299, rawName: 'AMZN Mktp US*A' });
  const b = await addTxn(card, { date: '2026-11-05', amount: -1_000, rawName: 'AMZN Mktp US*B' });
  await importOrders([order(), order({ externalOrderId: '111-0000002-0000002', total: 7_777 })]);
  const of = (id: string) =>
    client().api<OrdersResponse>('GET', `/v1/orders?transactionId=${id}&limit=1`);
  const found = (await of(a.id)).body;
  expect(found.orders.map((o) => o.externalOrderId)).toEqual(['111-0000001-0000001']);
  expect(found.counts).toMatchObject({ matched: 1, unmatched: 0 });
  expect((await of(b.id)).body.orders).toEqual([]);
  expect((await of('')).body.orders).toEqual([]);
});

describe('charges in parts, from the Chrome extension', () => {
  /** One charge of an order the shop charged in parts. */
  const part = (amount: number, chargedOn: string, patch: Partial<OrderImportItem> = {}) =>
    order({
      externalOrderId: `111-0000001-0000001/${amount}`,
      total: amount,
      items: [{ title: `Invented thing for ${amount}`, quantity: 1, amount }],
      shipments: [{ chargedOn, amount }],
      ...patch,
    });

  it('matches each charge by itself', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const a = await addTxn(card, { date: '2026-11-05', amount: -2_582, rawName: 'AMZN Mktp US*A' });
    const b = await addTxn(card, { date: '2026-11-19', amount: -4_687, rawName: 'AMZN Mktp US*B' });
    const res = await importOrders([part(2_582, '2026-11-04'), part(4_687, '2026-11-18')]);
    expect(res.body).toMatchObject({ new: 2, matched: 2 });
    expect((await stored()).map((o) => [o.externalOrderId, o.matchedTransactionId])).toEqual(
      expect.arrayContaining([
        ['111-0000001-0000001/2582', a.id],
        ['111-0000001-0000001/4687', b.id],
      ]),
    );
  });

  it('take the place of the same order from the file, unless it was settled', async () => {
    const card = await addAccount({ type: 'credit_card' });
    await addTxn(card, { date: '2026-11-05', amount: -2_582, rawName: 'AMZN Mktp US*A' });
    // The file has the order as one entry; the first charge already fits it.
    const whole = order({
      total: 7_269,
      shipments: [
        { chargedOn: '2026-11-04', amount: 2_582 },
        { chargedOn: '2026-11-18', amount: 4_687 },
      ],
    });
    await importOrders([whole, order({ externalOrderId: '111-0000009-0000009', total: 500 })]);
    expect((await importOrders([part(2_582, '2026-11-04')])).body).toMatchObject({
      new: 1,
      matched: 1,
    });
    expect((await stored()).map((o) => [o.externalOrderId, o.status]).sort()).toEqual([
      ['111-0000001-0000001/2582', 'matched'],
      ['111-0000009-0000009', 'unmatched'],
    ]);
    // The file read again leaves the parts alone.
    expect((await importOrders([whole])).body).toMatchObject({ new: 0, unchanged: 1 });
    expect(await stored()).toHaveLength(2);

    // An order the person put aside stays aside.
    const other = (await stored()).find((o) => o.externalOrderId === '111-0000009-0000009')!;
    await client().api('POST', `/v1/orders/${other.id}/dismiss`);
    const late = part(500, '2026-11-05', { externalOrderId: '111-0000009-0000009/500' });
    expect((await importOrders([late])).body).toMatchObject({ new: 0, unchanged: 1 });
  });

  it('puts same-price orders in pairs by the day each was charged', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const first = await addTxn(card, { date: '2026-11-04', amount: -999, rawName: 'AMZN Mktp*1' });
    const second = await addTxn(card, { date: '2026-11-07', amount: -999, rawName: 'AMZN Mktp*2' });
    const same = (id: string, chargedOn: string) =>
      part(999, chargedOn, { externalOrderId: id, orderedOn: '2026-11-02' });
    const res = await importOrders([same('B', '2026-11-06'), same('A', '2026-11-03')]);
    expect(res.body).toMatchObject({ matched: 2, ambiguous: 0 });
    const by = new Map((await stored()).map((o) => [o.externalOrderId, o.matchedTransactionId]));
    expect(by.get('A')).toBe(first.id);
    expect(by.get('B')).toBe(second.id);
  });

  it('leaves same-price orders to the person when the numbers do not fit', async () => {
    const card = await addAccount({ type: 'credit_card' });
    for (const [n, date] of ['2026-11-04', '2026-11-05', '2026-11-06'].entries())
      await addTxn(card, { date, amount: -999, rawName: `AMZN Mktp*${n}` });
    const same = (id: string, patch: Partial<OrderImportItem> = {}) =>
      part(999, '2026-11-04', { externalOrderId: id, ...patch });
    expect((await importOrders([same('A'), same('B')])).body).toMatchObject({ ambiguous: 2 });
    // Three orders for three charges, but nobody knows when one of them was charged.
    expect((await importOrders([same('C', { shipments: [] })])).body).toMatchObject({
      ambiguous: 1,
    });
  });

  it('keeps Target and Amazon apart', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const target = await addTxn(card, {
      date: '2026-11-05',
      amount: -4_299,
      rawName: 'TARGET        00012345',
    });
    await importOrders([order({ externalOrderId: '1' })]);
    const res = await importOrders([order({ externalOrderId: '1' })], 'target');
    expect(res.body).toMatchObject({ new: 1, matched: 1 });
    expect((await stored()).map((o) => [o.source, o.matchedTransactionId]).sort()).toEqual([
      ['amazon', null],
      ['target', target.id],
    ]);
  });
});

describe('the key of the Chrome extension', () => {
  const api = client().api;

  it('sends orders in and opens nothing else', async () => {
    expect((await api('GET', '/v1/orders/key')).body).toEqual({ key: null });
    const made = await api<OrderKeyCreateResponse>('POST', '/v1/orders/key');
    expect(made.status).toBe(201);
    expect(made.body.token).toMatch(/^pbo_[A-Za-z0-9_-]{43}$/);
    const { token } = made.body;
    const send = (key: string) =>
      api('POST', '/v1/orders/import', { source: 'target', orders: [order()] }, key);
    expect((await send(token)).status).toBe(200);
    expect(await stored()).toHaveLength(1);
    for (const [method, path] of [
      ['GET', '/v1/orders'],
      ['GET', '/v1/orders/key'],
      ['POST', '/v1/orders/key'],
      ['GET', '/v1/dataset'],
      ['GET', '/v1/orders/import'],
      ['POST', '/v1/orders/import/../key'],
    ] as const)
      expect((await api(method, path, undefined, token)).status, `${method} ${path}`).toBe(401);
    expect((await send(`${token}x`)).status).toBe(401);
    const { body } = await api<{ key: { lastUsedAt: string | null } }>('GET', '/v1/orders/key');
    expect(body.key.lastUsedAt).toMatch(/^\d{4}-/);
    // Only its hash is kept.
    const row = await db.prepare('SELECT * FROM order_import_key').first();
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it('stops working when a new one is made or it is taken back', async () => {
    const first = (await api<OrderKeyCreateResponse>('POST', '/v1/orders/key')).body.token;
    const second = (await api<OrderKeyCreateResponse>('POST', '/v1/orders/key')).body.token;
    const send = (key: string) =>
      api('POST', '/v1/orders/import', { source: 'amazon', orders: [] }, key);
    expect((await send(first)).status).toBe(401);
    expect((await send(second)).status).toBe(200);
    expect((await api('DELETE', '/v1/orders/key')).body).toEqual({ key: null });
    expect((await send(second)).status).toBe(401);
  });
});

describe('what was bought decides the category', () => {
  async function matchedOrder(patch: Partial<OrderImportItem> = {}) {
    const card = await addAccount({ type: 'credit_card' });
    const charge = await addTxn(card, {
      date: '2026-11-04',
      amount: -4_299,
      rawName: 'AMZN Mktp US*IN1',
      categoryId: 'cat_fees',
    });
    await importOrders([order(patch)]);
    const [o] = await stored();
    return { charge, order: o! };
  }

  it('sorts the lines of a split by item, and says what each was', async () => {
    const { charge, order: o } = await matchedOrder();
    const ai = fakeAi();
    // The lines have no ids before the split, so the stand-in reads them off the question.
    ai.client.complete = async (req) => {
      ai.calls.push(req);
      const rows = req.prompt.split('\n').filter((l) => l.startsWith('txn_'));
      return JSON.stringify({
        results: rows.map((r) => ({
          id: r.split(' | ')[0],
          category: r.includes('lamp') ? 'Household' : 'Shopping',
          confidence: 0.9,
        })),
      });
    };
    const res = await client(ai.deps).api<OrderApplyResponse>('POST', `/v1/orders/${o.id}/apply`);
    expect(res.status).toBe(200);
    expect(res.body.children.map((t) => [t.name, t.categoryId])).toEqual([
      ['Invented desk lamp', 'cat_household'],
      ['Invented cable pack (x2)', 'cat_shopping'],
    ]);
    expect(res.body.children.every((t) => t.categorySource === 'ai')).toBe(true);
    expect(ai.calls[0]!.prompt).toContain('| AMZN Mktp US*IN1 | -27.56 USD | Invented desk lamp');
    // Rules for the shop leave the parts alone.
    await db
      .prepare(
        `INSERT INTO rules (id, name, enabled, priority, match, conditions, actions, source, created_at, updated_at)
         VALUES ('rule_x', 'Amazon', 1, 1, 'all', ?, ?, 'user', '2026-01-01', '2026-01-01')`,
      )
      .bind(
        JSON.stringify([{ field: 'rawName', op: 'contains', value: 'AMZN' }]),
        JSON.stringify([{ type: 'set_category', categoryId: 'cat_groceries' }]),
      )
      .run();
    await runRules(db);
    const lines = (await allTxns()).filter((t) => t.splitParentId === charge.id);
    expect(lines.map((t) => t.categoryId).sort()).toEqual(['cat_household', 'cat_shopping']);
  });

  it('keeps the category of the charge on every line without the AI', async () => {
    const { order: o } = await matchedOrder();
    const res = await client().api<OrderApplyResponse>('POST', `/v1/orders/${o.id}/apply`);
    expect(res.body.children.map((t) => t.categoryId)).toEqual(['cat_fees', 'cat_fees']);
  });

  it('goes by the item for a whole charge, ahead of what was learned about the shop', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const food = await addTxn(card, {
      date: '2026-11-04',
      amount: -1_899,
      rawName: 'AMAZON.COM',
    });
    const other = await addTxn(card, {
      date: '2026-11-04',
      amount: -700,
      rawName: 'AMAZON.COM',
    });
    await db
      .prepare(
        `INSERT INTO ai_examples (id, normalized_name, raw_name, amount, currency, category_id, created_at)
         VALUES ('ex_1', ?, 'AMAZON.COM', -500, 'USD', 'cat_shopping', '2026-10-01')`,
      )
      .bind(merchantKey('AMAZON.COM'))
      .run();
    await importOrders([
      order({ total: 1_899, items: [{ title: 'Invented cat food', quantity: 1, amount: 1_899 }] }),
    ]);
    const ai = fakeAi({ categorize: { [food.id]: { category: 'Groceries', confidence: 0.92 } } });
    await runCategorization(testEnv, {}, ai.deps);
    const by = new Map((await allTxns()).map((t) => [t.id, t.categoryId]));
    expect(by.get(food.id)).toBe('cat_groceries');
    expect(by.get(other.id)).toBe('cat_shopping');
    expect(ai.calls[0]!.prompt).toContain(' | Invented cat food');

    // Correcting it teaches nothing about the shop: the next purchase there is something else.
    await client().api('PATCH', `/v1/transactions/${food.id}`, { categoryId: 'cat_household' });
    const learned = await db
      .prepare(
        `SELECT (SELECT count(*) FROM rules) AS rules, (SELECT count(*) FROM ai_examples) AS examples`,
      )
      .first();
    expect(learned).toEqual({ rules: 0, examples: 1 });
  });

  it('falls back to what was learned when the AI has no answer', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const t = await addTxn(card, { date: '2026-11-04', amount: -1_899, rawName: 'AMAZON.COM' });
    await db
      .prepare(
        `INSERT INTO ai_examples (id, normalized_name, raw_name, amount, currency, category_id, created_at)
         VALUES ('ex_1', ?, 'AMAZON.COM', -500, 'USD', 'cat_shopping', '2026-10-01')`,
      )
      .bind(merchantKey('AMAZON.COM'))
      .run();
    await importOrders([
      order({ total: 1_899, items: [{ title: 'Invented thing', quantity: 1, amount: 1_899 }] }),
    ]);
    await runCategorization(testEnv, {}, fakeAi().deps);
    expect((await allTxns()).find((x) => x.id === t.id)).toMatchObject({
      categoryId: 'cat_shopping',
      aiCategoryConfidence: 0.5,
    });
  });
});
