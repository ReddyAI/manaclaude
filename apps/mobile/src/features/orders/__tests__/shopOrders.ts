import {
  orderSplitLines,
  type FinanceDataset,
  type Order,
  type OrderStatus,
  type Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { json, type Call } from '../../../data/backend/__tests__/helpers';

/** Invented shop orders and a stand-in Worker that keeps them, for the tests of this folder. */

export const charge = (id: string, date: string, amount: number, name = 'Amazon'): Transaction => ({
  ...createSampleData().transactions.find((t) => t.accountId === 'acc_card_cashback')!,
  id,
  date,
  amount,
  originalAmount: amount,
  currency: 'USD',
  name,
  rawName: name === 'Amazon' ? 'AMZN Mktp US*INVENTED' : name.toUpperCase(),
  merchantId: null,
  splitParentId: null,
  isSplitParent: false,
  transferLinkId: null,
  receiptId: null,
  pending: false,
  excluded: false,
});

export function withCharges(...charges: Transaction[]): FinanceDataset {
  const d = createSampleData();
  return { ...d, transactions: [...d.transactions, ...charges] };
}

export const order = (id: string, more: Partial<Order> = {}): Order => ({
  id,
  source: 'amazon',
  externalOrderId: `112-000000${id.slice(-1)}-0000001`,
  orderedOn: '2026-10-28',
  total: 4_299,
  currency: 'USD',
  items: [
    { title: 'Invented desk lamp', quantity: 1, amount: 2_500 },
    { title: 'Invented cable pack', quantity: 2, amount: 1_500 },
  ],
  shipments: [],
  matchedTransactionId: null,
  status: 'unmatched',
  createdAt: '2026-11-01T12:00:00.000Z',
  updatedAt: '2026-11-01T12:00:00.000Z',
  ...more,
});

/** Answers like the real Worker for the calls the app makes. `refuse` lists orders that can't be split. */
export function shopWorker(
  start: Order[],
  data: FinanceDataset,
  { refuse = [] }: { refuse?: string[] } = {},
) {
  let orders = start;
  const statuses: OrderStatus[] = ['matched', 'ambiguous', 'unmatched', 'dismissed', 'applied'];
  const list = (call: Call) => {
    const of = new URLSearchParams(call.search).get('transactionId');
    const found = of ? orders.filter((o) => o.matchedTransactionId === of) : orders;
    const counts = Object.fromEntries(
      statuses.map((s) => [s, found.filter((o) => o.status === s).length]),
    );
    return json(200, { orders: found, nextCursor: null, counts });
  };
  const apply = (id: string) => () => {
    if (refuse.includes(id))
      return json(409, { error: 'already_split', message: 'Split already.' });
    const before = orders.find((o) => o.id === id)!;
    const applied: Order = { ...before, status: 'applied' };
    orders = orders.map((o) => (o.id === id ? applied : o));
    const parent = data.transactions.find((t) => t.id === applied.matchedTransactionId)!;
    return json(200, {
      order: applied,
      parent: { ...parent, isSplitParent: true },
      children: orderSplitLines(applied.items, -parent.amount, 'cat_shopping').map((line, i) => ({
        ...parent,
        id: `${parent.id}_${i + 1}`,
        amount: line.amount,
        name: line.name,
        notes: line.notes,
        categoryId: line.categoryId,
        splitParentId: parent.id,
      })),
    });
  };
  return {
    'GET /v1/orders': list,
    ...Object.fromEntries(start.map((o) => [`POST /v1/orders/${o.id}/apply`, apply(o.id)])),
  };
}
