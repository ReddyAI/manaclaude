import { NO_SHARING, type SharingRule } from '@manaclaude/shared';
import { held, json, settle } from '../../../data/backend/__tests__/helpers';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { resetBackendForTests } from '../../../data/backend/sync';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { goLive } from '../../transactions/__tests__/live';
import { answerCredit, releaseCredit } from '../../transactions/actions';
import { getSharing, sharePurchase, stopSharing } from '../actions';
import { keepSharing, resetKeeperForTests } from '../keeper';
import {
  change,
  equally,
  incoming,
  now,
  owes,
  partsOf,
  purchase,
  SAM,
  withPeople,
} from './helpers';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

/** Runs it until there is nothing left, as the app does after each change. */
function run(): number {
  let steps = 0;
  while (keepSharing()) {
    steps += 1;
    if (steps > 500) throw new Error('it never ends');
  }
  return steps;
}
const always = (match: string, since: string): SharingRule => ({
  id: 'share_1',
  on: 'shop',
  match,
  split: equally(SAM),
  since,
});

beforeEach(() => {
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  withPeople();
});

it('divides what is always shared, from the day you said, and leaves it to be checked', () => {
  const shop = purchase((t) => t.categoryId === 'cat_groceries').name;
  const there = getFinance().transactions.filter(
    (t) => t.name === shop && t.amount < 0 && !t.pending && t.kind === 'regular',
  );
  expect(there.length).toBeGreaterThan(2);
  const since = there[1]!.date;
  const wasReviewed = there[0]!.reviewed;
  updateSettings({ sharing: { ...NO_SHARING, rules: [always(shop, since)] } });
  const due = there.filter((t) => t.date >= since);
  expect(run()).toBe(due.length);
  for (const t of due) expect(partsOf(t.id)).toHaveLength(2);
  for (const t of there.filter((x) => x.date < since)) expect(partsOf(t.id)).toEqual([]);
  expect(now(due[0]!.id).reviewed).toBe(wasReviewed);
  // Taking one out holds.
  stopSharing(due[0]!.id);
  expect(run()).toBe(0);
  expect(partsOf(due[0]!.id)).toEqual([]);
});

it('divides a pending one you shared as soon as it posts', () => {
  const txn = purchase();
  change(txn.id, { pending: true });
  sharePurchase(txn.id, equally(SAM));
  expect(run()).toBe(0);
  change(txn.id, { pending: false, amount: txn.amount - 200 });
  expect(run()).toBeGreaterThan(0);
  expect(partsOf(txn.id)).toHaveLength(2);
  expect(getSharing().waiting).toEqual([]);
});

it('forgets a pending one the bank took back', () => {
  const txn = purchase();
  change(txn.id, { pending: true });
  sharePurchase(txn.id, equally(SAM));
  const data = getFinance();
  setFinance({ ...data, transactions: data.transactions.filter((t) => t.id !== txn.id) });
  expect(run()).toBe(1);
  expect(getSharing().waiting).toEqual([]);
});

it('takes a payment off their account when the name is theirs, and only asks when unsure', () => {
  const txn = purchase();
  sharePurchase(txn.id, equally(SAM));
  const owed = owes(SAM).USD!;
  const maybe = incoming('in_maybe', 'VENMO CASHOUT', owed);
  const sure = incoming('in_sure', 'Zelle payment from SAM RIVERA 0091', owed - 100);
  expect(run()).toBe(1);
  expect(now(sure.id)).toMatchObject({ kind: 'transfer', tagIds: [SAM.id], reviewed: false });
  expect(now(maybe.id).kind).toBe('regular');
  expect(owes(SAM)).toEqual({ USD: 100 });
});

it('divides a refund like its purchase, and makes it whole again when it was for another', async () => {
  const [first, second, third] = getFinance().transactions.filter(
    (t) =>
      t.amount < -1000 &&
      t.currency === 'USD' &&
      t.kind === 'regular' &&
      !t.pending &&
      !t.isSplitParent &&
      !t.splitParentId,
  );
  sharePurchase(first!.id, equally(SAM));
  sharePurchase(second!.id, equally(SAM));
  const owed = owes(SAM).USD!;
  const refund = incoming('in_refund', 'REFUND', 900);
  const isFor = async (purchaseId: string) => {
    answerCredit(refund.id, { purchaseId });
    // The answer is saved first.
    await settle();
    return run();
  };
  expect(await isFor(first!.id)).toBe(1);
  expect(partsOf(refund.id)).toHaveLength(2);
  expect(owes(SAM).USD).toBe(owed - 450);
  // Your own part's category stays with it.
  const mine = partsOf(refund.id).find((t) => t.kind === 'regular')!;
  change(mine.id, { categoryId: 'cat_travel' });

  releaseCredit(refund.id);
  await settle();
  expect(run()).toBe(0);
  expect(partsOf(refund.id)).toEqual([]);
  expect(now(refund.id)).toMatchObject({ isSplitParent: false, categoryId: 'cat_travel' });
  expect(owes(SAM).USD).toBe(owed);

  // Linked again, to another shared one, and to one that is yours alone.
  expect(await isFor(first!.id)).toBe(1);
  expect(await isFor(second!.id)).toBe(1);
  expect(owes(SAM).USD).toBe(owed - 450);
  expect(await isFor(third!.id)).toBe(0);
  expect(partsOf(refund.id)).toEqual([]);
  expect(owes(SAM).USD).toBe(owed);
});

it('divides a refund only once it is saved what the refund is for', async () => {
  const bought = purchase();
  sharePurchase(bought.id, equally(SAM));
  const refund = incoming('in_refund', 'REFUND', 900);
  let stored = getFinance();
  const path = `/v1/transactions/${refund.id}`;
  const answer = held();
  const backend = await goLive(stored, {
    'GET /v1/dataset': () => json(200, stored),
    [`PUT ${path}/money-back`]: () => answer.promise,
    [`POST ${path}/split`]: () => json(500, { error: 'server_error', message: 'Out of order' }),
  });
  const splits = () => backend.sent(`POST ${path}/split`).length;
  answerCredit(refund.id, { purchaseId: bought.id });
  expect(keepSharing()).toBe(false);
  expect(splits()).toBe(0);
  // The Worker answers, and the books it sends now have the link.
  stored = getFinance();
  answer.release(200, {});
  await settle(20);
  expect(keepSharing()).toBe(true);
  await settle(20);
  expect(splits()).toBe(1);
  backend.restore();
});

it('waits for your own data and does not try a failed one again', async () => {
  const data = withPeople();
  const txn = purchase((t) => t.categoryId === 'cat_groceries' && t.reviewed);
  const rule = { ...always(txn.name, txn.date) };
  const path = `POST /v1/transactions/${txn.id}/split`;
  // Before the first load nothing is touched: what is on screen may be old.
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  updateSettings({ sharing: { ...NO_SHARING, rules: [rule] } });
  expect(keepSharing()).toBe(false);

  const backend = await goLive(data, {
    [path]: () => json(500, { error: 'server_error', message: 'Out of order' }),
  });
  resetKeeperForTests();
  expect(keepSharing()).toBe(true);
  await settle(20);
  expect(backend.sent(path).length).toBeGreaterThan(0);
  expect(partsOf(txn.id)).toEqual([]);
  const sent = backend.sent(path).length;
  while (keepSharing()) await settle(20);
  expect(backend.sent(path)).toHaveLength(sent);
  backend.restore();
});
