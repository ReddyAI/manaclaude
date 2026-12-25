import { describe, expect, it } from 'vitest';
import {
  itemsForCharge,
  newestOrderFirst,
  orderCandidates,
  orderNumber,
  orderSplitLines,
  type OrderItem,
  type Transaction,
} from '../src';

/** What a shop order says about a card charge. Invented items only. */

const item = (title: string, amount: number, more: Partial<OrderItem> = {}): OrderItem => ({
  title,
  quantity: 1,
  amount,
  ...more,
});
const amounts = (items: OrderItem[], charged: number) =>
  orderSplitLines(items, charged, null).map((l) => l.amount);

describe('orderNumber', () => {
  it('leaves out the part of an order that was charged in parts', () => {
    expect(orderNumber('112-0000001-0000001')).toBe('112-0000001-0000001');
    expect(orderNumber('902000000001/2582')).toBe('902000000001');
  });
});

describe('itemsForCharge', () => {
  const lamp = item('Lamp', 2_500, { shippedOn: '2026-11-04' });
  const cable = item('Cable', 1_500, { shippedOn: '2026-11-09' });
  const order = {
    total: 4_299,
    items: [lamp, cable],
    shipments: [
      { chargedOn: '2026-11-04', amount: 2_700 },
      { chargedOn: '2026-11-09', amount: 1_599 },
    ],
  };

  it('takes the items of the shipment a charge paid for', () => {
    expect(itemsForCharge(order, 2_700)).toEqual([lamp]);
    expect(itemsForCharge(order, 1_599)).toEqual([cable]);
  });

  it('takes every item for the whole order, or when nothing says which', () => {
    expect(itemsForCharge(order, 4_299)).toEqual([lamp, cable]);
    expect(itemsForCharge(order, 999)).toEqual([lamp, cable]);
    const undated = { ...order, items: [item('Lamp', 2_500), item('Cable', 1_500)] };
    expect(itemsForCharge(undated, 2_700)).toHaveLength(2);
  });
});

describe('orderSplitLines', () => {
  it('shares tax and shipping out, and always adds up to the charge', () => {
    expect(amounts([item('Lamp', 2_500), item('Cable', 1_500)], 4_299)).toEqual([-2_687, -1_612]);
    expect(amounts([item('A', 333), item('B', 333), item('C', 334)], 1_001)).toEqual([
      -333, -333, -335,
    ]);
  });

  it('takes a discount off each item', () => {
    expect(amounts([item('Lamp', 3_000), item('Cable', 1_000)], 3_600)).toEqual([-2_700, -900]);
  });

  it('leaves out what was free, and shares evenly when no item has a price', () => {
    expect(amounts([item('Lamp', 2_500), item('Free sample', 0)], 2_600)).toEqual([-2_600]);
    expect(amounts([item('Lamp', 0), item('Cable', 0)], 1_001)).toEqual([-501, -500]);
  });

  it('names each line after its item, with how many were bought', () => {
    const [line] = orderSplitLines([item(' Cable ', 1_500, { quantity: 2 })], 1_500, 'cat_x');
    expect(line).toEqual({
      amount: -1_500,
      categoryId: 'cat_x',
      name: 'Cable (x2)',
      notes: 'Cable (x2)',
    });
  });

  it('gives nothing for an order without items', () => {
    expect(orderSplitLines([], 1_500, null)).toEqual([]);
  });
});

describe('orderCandidates', () => {
  const charge = (more: Partial<Transaction>) =>
    ({
      id: 'txn_a',
      date: '2026-11-06',
      amount: -2_100,
      currency: 'USD',
      name: 'Corner store',
      rawName: 'POS 0001',
      merchantId: 'mer_shop',
      splitParentId: null,
      ...more,
    }) as Transaction;
  const order = { orderedOn: '2026-11-05', total: 2_100, currency: 'USD', shipments: [] };
  const merchants = new Map([['mer_shop', { name: 'Target' }]]);

  it('knows the shop by the name you gave the merchant', () => {
    expect(orderCandidates({ ...order, source: 'target' }, [charge({})], { merchants })).toEqual([
      charge({}),
    ]);
    expect(orderCandidates({ ...order, source: 'amazon' }, [charge({})], { merchants })).toEqual(
      [],
    );
  });

  it('leaves out charges in another currency, split lines and charges already used', () => {
    const target = { ...order, source: 'target' as const };
    const none = (t: Transaction, taken = new Set<string>()) =>
      expect(orderCandidates(target, [t], { merchants, taken })).toEqual([]);
    none(charge({ currency: 'INR' }));
    none(charge({ splitParentId: 'txn_parent' }));
    none(charge({}), new Set(['txn_a']));
  });
});

it('puts the newest order first', () => {
  const o = (id: string, orderedOn: string) => ({ id, orderedOn });
  expect(
    [o('a', '2026-11-01'), o('b', '2026-11-03'), o('c', '2026-11-03')]
      .sort(newestOrderFirst)
      .map((x) => x.id),
  ).toEqual(['c', 'b', 'a']);
});
