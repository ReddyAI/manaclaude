import type { Transaction } from '@manaclaude/shared';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { getFinance } from '../../../data/store';
import { goLive } from '../../transactions/__tests__/live';
import { addCashTransaction } from '../../transactions/actions';
import {
  addTheirPurchase,
  answerAsk,
  changeShare,
  getSharing,
  putOnAccount,
  removePerson,
  renamePerson,
  settleInCash,
  sharePurchase,
  stopSharing,
  takeOffAccount,
} from '../actions';
import {
  change,
  equally,
  incoming,
  lookups,
  now,
  owes,
  partsOf,
  PRIYA,
  purchase,
  SAM,
  withPeople,
} from './helpers';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

beforeEach(() => {
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  withPeople();
});

describe('sharing a purchase', () => {
  it('leaves your part in its category and puts the rest on their accounts', () => {
    const txn = purchase((t) => t.categoryId === 'cat_groceries');
    expect(sharePurchase(txn.id, equally(SAM, PRIYA))).toBeNull();
    const [mine, sam, priya] = partsOf(txn.id);
    expect(mine).toMatchObject({ categoryId: 'cat_groceries', kind: 'regular', reviewed: true });
    expect(sam).toMatchObject({ kind: 'transfer', tagIds: [SAM.id], categoryId: 'cat_transfer' });
    expect(sam!.name).toBe(`Sam Rivera's share of ${txn.name}`);
    expect(mine!.amount + sam!.amount + priya!.amount).toBe(txn.amount);
    expect(owes(SAM)).toEqual({ USD: -sam!.amount });
    expect(now(txn.id)).toMatchObject({ isSplitParent: true, reviewed: true });
  });

  it('needs no split when all of it is for one person', () => {
    const txn = purchase();
    sharePurchase(txn.id, { mine: 0, others: [{ person: SAM.id, weight: 1 }] });
    expect(partsOf(txn.id)).toEqual([]);
    expect(now(txn.id)).toMatchObject({ kind: 'transfer', tagIds: [SAM.id], reviewed: true });
    expect(owes(SAM)).toEqual({ USD: -txn.amount });
    takeOffAccount(txn.id);
    expect(now(txn.id)).toMatchObject({ kind: 'regular', tagIds: [] });
    expect(owes(SAM)).toEqual({});
    // It isn't put back by itself.
    expect(getSharing().leftAlone).toEqual([txn.id]);
  });

  it('keeps a pending one until it posts', () => {
    const txn = purchase();
    change(txn.id, { pending: true, reviewed: false });
    expect(sharePurchase(txn.id, equally(SAM))).toBeNull();
    expect(partsOf(txn.id)).toEqual([]);
    expect(getSharing().waiting).toEqual([{ transactionId: txn.id, split: equally(SAM) }]);
    expect(now(txn.id).reviewed).toBe(true);
    stopSharing(txn.id);
    expect(getSharing().waiting).toEqual([]);
  });

  it('says why something cannot be shared', () => {
    const linked = getFinance().transactions.find((t) => t.transferLinkId)!;
    expect(sharePurchase(linked.id, equally(SAM))).toMatch(/your own accounts/);
    expect(sharePurchase('gone', equally(SAM))).toMatch(/no longer there/);
  });

  it('can be divided in another way, with what your part says kept', () => {
    const txn = purchase((t) => t.categoryId === 'cat_groceries');
    sharePurchase(txn.id, equally(SAM));
    change(partsOf(txn.id)[0]!.id, { categoryId: 'cat_dining', notes: 'Pizza night' });
    expect(changeShare(txn.id, equally(SAM, PRIYA))).toBeNull();
    const parts = partsOf(txn.id);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatchObject({ categoryId: 'cat_dining', notes: 'Pizza night' });
    changeShare(txn.id, { mine: 0, others: [{ person: PRIYA.id, weight: 1 }] });
    expect(partsOf(txn.id)).toEqual([]);
    expect(now(txn.id)).toMatchObject({ kind: 'transfer', tagIds: [PRIYA.id], reviewed: true });
    expect(owes(SAM)).toEqual({});
    expect(owes(PRIYA)).toEqual({ USD: -txn.amount });
  });

  it('is yours alone again afterwards, in the category you gave your part', () => {
    const txn = purchase((t) => t.categoryId === 'cat_groceries');
    sharePurchase(txn.id, equally(SAM));
    change(partsOf(txn.id)[0]!.id, { categoryId: 'cat_dining' });
    stopSharing(txn.id);
    expect(partsOf(txn.id)).toEqual([]);
    expect(now(txn.id)).toMatchObject({ isSplitParent: false, categoryId: 'cat_dining' });
    expect(getSharing().leftAlone).toEqual([txn.id]);
    expect(lookups().shared.purchases.size).toBe(0);
    // Sharing it by hand again is fine.
    sharePurchase(txn.id, equally(SAM));
    expect(getSharing().leftAlone).toEqual([]);
  });
});

describe('being paid back', () => {
  it('takes a payment off what they owe and learns the name on it', () => {
    const txn = purchase();
    sharePurchase(txn.id, equally(SAM));
    const owed = owes(SAM).USD!;
    const paid = incoming('in1', 'Zelle payment from SAMUEL RIVERA 88412', owed - 100);
    answerAsk(paid.id, { kind: 'payback', person: SAM.id, text: '' });
    expect(now(paid.id)).toMatchObject({ kind: 'transfer', tagIds: [SAM.id], reviewed: true });
    expect(owes(SAM)).toEqual({ USD: 100 });
    expect(getSharing().paysAs[SAM.id]).toEqual(['samuel rivera']);
  });

  it('settles in cash through the wallet', () => {
    const txn = purchase();
    sharePurchase(txn.id, equally(SAM));
    const owed = owes(SAM).USD!;
    const wallet = () =>
      getFinance().accounts.find((a) => a.type === 'cash' && a.currency === 'USD')!.balance;
    const before = wallet();
    expect(settleInCash(SAM, owed, 'USD')).toBeNull();
    expect(owes(SAM)).toEqual({});
    expect(wallet()).toBe(before + owed);
    settleInCash(SAM, -2_000, 'USD');
    expect(owes(SAM)).toEqual({ USD: 2_000 });
    expect(settleInCash(SAM, 100, 'EUR')).toMatch(/Add a cash account in EUR/);
  });

  it('counts your part of what they paid for, and evens the wallet out', () => {
    const wallet = () =>
      getFinance().accounts.find((a) => a.type === 'cash' && a.currency === 'USD')!.balance;
    const before = wallet();
    const entry = { name: 'Movie tickets', mine: 1_450, currency: 'USD', date: '2026-11-04' };
    expect(addTheirPurchase(SAM, { ...entry, categoryId: 'cat_dining' })).toBeNull();
    expect(owes(SAM)).toEqual({ USD: -1_450 });
    expect(wallet()).toBe(before);
    const made = getFinance().transactions.filter((t) => t.name.includes('Movie tickets'));
    expect(made.map((t) => [t.amount, t.kind, t.categoryId]).sort()).toEqual([
      [-1_450, 'regular', 'cat_dining'],
      [1_450, 'transfer', 'cat_transfer'],
    ]);
  });
});

describe('people', () => {
  it('renames one and removes one with nothing on their account', async () => {
    await renamePerson(SAM, ' Samuel ');
    expect(getFinance().tags.find((t) => t.id === SAM.id)!.name).toBe('Samuel');
    await removePerson(PRIYA.id);
    expect(getFinance().tags.some((t) => t.id === PRIYA.id)).toBe(false);
  });
});

describe('what the backend is asked', () => {
  const saved = (body: unknown, txn: Transaction): Transaction => ({
    ...txn,
    ...(body as Partial<Transaction>),
  });

  it('marks it reviewed, then makes one split under a key every device shares', async () => {
    const data = withPeople();
    const txn = purchase((t) => !t.reviewed);
    const path = `/v1/transactions/${txn.id}`;
    const order: string[] = [];
    const backend = await goLive(data, {
      [`POST ${path}/review`]: () => {
        order.push('review');
        return json(200, { transaction: { ...txn, reviewed: true } });
      },
      [`POST ${path}/split`]: (call) => {
        order.push('split');
        const { lines } = call.body as { lines: { amount: number }[] };
        return json(200, {
          parent: { ...txn, reviewed: true, isSplitParent: true },
          children: lines.map((l, i) => ({
            ...txn,
            ...l,
            id: `${txn.id}_s${i}`,
            splitParentId: txn.id,
            reviewed: true,
          })),
        });
      },
    });
    sharePurchase(txn.id, equally(SAM));
    await settle(20);
    expect(order).toEqual(['review', 'split']);
    const [split] = backend.sent(`POST ${path}/split`);
    expect(split!.body).toMatchObject({
      idempotencyKey: `share_${txn.id}`,
      lines: [
        { categoryId: txn.categoryId },
        { kind: 'transfer', tagIds: [SAM.id], categoryId: 'cat_transfer' },
      ],
    });
    backend.restore();
  });

  it('puts cash on their account in a second step, because an entry has no kind', async () => {
    const data = withPeople();
    let made: Transaction | null = null;
    const backend = await goLive(data, {
      'POST /v1/cash': (call) => {
        made = saved({ ...(call.body as object), id: 'txn_cash_9' }, purchase());
        return json(201, { transaction: made });
      },
      'PATCH /v1/transactions/txn_cash_9': (call) =>
        json(200, { transaction: saved(call.body, made!) }),
    });
    settleInCash(SAM, 2_500, 'USD', '2026-11-04');
    await settle(20);
    expect(backend.sent('POST /v1/cash')[0]!.body).toMatchObject({
      amount: 2_500,
      name: 'Cash from Sam Rivera',
      date: '2026-11-04',
    });
    expect(backend.sent('PATCH /v1/transactions/txn_cash_9')[0]!.body).toEqual({
      kind: 'transfer',
      tagIds: [SAM.id],
    });
    backend.restore();
  });
});

it('leaves an ordinary cash entry alone', () => {
  const wallet = getFinance().accounts.find((a) => a.type === 'cash' && a.currency === 'USD')!;
  addCashTransaction({
    accountId: wallet.id,
    amount: 500,
    direction: 'expense',
    categoryId: 'cat_coffee',
  });
  expect(getFinance().transactions.some((t) => t.kind === 'transfer' && t.amount === -500)).toBe(
    false,
  );
  putOnAccount('gone', SAM.id);
  expect(owes(SAM)).toEqual({});
});
