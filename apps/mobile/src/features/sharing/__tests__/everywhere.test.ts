import {
  billCharges,
  summarizeSpending,
  type Alert,
  type RecurringItem,
  type TransactionFilter,
} from '@manaclaude/shared';
import { getFinance } from '../../../data/store';
import { realAlerts } from '../../alerts/shownAlerts';
import { transactionsCsv } from '../../export/transactionsCsv';
import { calendarDays } from '../../recurring/calendarDays';
import { planBulk } from '../../transactions/bulk';
import { categoryTarget, describeTransaction } from '../../transactions/display';
import { countedFor, findTransactions, noFilter } from '../../transactions/filters';
import { pickCategory, splitTransaction } from '../../transactions/actions';
import { resolveHandSplit } from '../../transactions/handSplit';
import { changeShare, putOnAccount, sharePurchase } from '../actions';
import {
  change,
  equally,
  incoming,
  lookups,
  now,
  partsOf,
  PRIYA,
  purchase,
  SAM,
  withPeople,
} from './helpers';

const TODAY = '2026-11-05';
const find = (patch: Partial<TransactionFilter>) =>
  findTransactions(getFinance(), lookups(), { ...noFilter(), ...patch }, TODAY);
const groceries = () => purchase((t) => t.categoryId === 'cat_groceries' && t.amount % 2 === 0);
/** A split counts through its parts, as in every total. */
const sum = (list: readonly { amount: number; isSplitParent?: boolean }[]) =>
  list.reduce((s, t) => (t.isSplitParent ? s : s + t.amount), 0);

beforeEach(() => {
  withPeople();
});

describe('lists', () => {
  it('show your part, and the whole charge in its account', () => {
    const txn = groceries();
    sharePurchase(txn.id, equally(SAM));
    const row = describeTransaction(now(txn.id), lookups());
    expect(row.part?.amount).toBe(txn.amount / 2);
    expect(row.subtitle).toMatch(/^Your share of \$[\d,.]+ · Groceries · /);
    const own = describeTransaction(now(txn.id), lookups(), true);
    expect(own.part?.amount).toBe(txn.amount);
    expect(own.subtitle).toMatch(/^Shared, yours is \$[\d,.]+ · Groceries$/);
  });

  it('say whose account a payment is on, without a category', () => {
    const paid = incoming('in1', 'Zelle from SAM RIVERA', 5_000);
    putOnAccount(paid.id, SAM.id);
    const row = describeTransaction(now(paid.id), lookups());
    expect(row).toMatchObject({ neutral: true, person: SAM });
    expect(row.subtitle).toMatch(/^Sam Rivera paid you back · /);
    expect(categoryTarget(now(paid.id), lookups())).toBeNull();
  });
});

describe('filters', () => {
  it('count only your part, in a category and without any filter', () => {
    const txn = groceries();
    const before = sum(find({ categoryIds: ['cat_groceries'] }).counted);
    const all = sum(find({}).counted);
    sharePurchase(txn.id, equally(SAM));
    const found = find({ categoryIds: ['cat_groceries'] });
    expect(sum(found.counted)).toBe(before - txn.amount / 2);
    // Your own part is all there is to say about it.
    expect(found.partial.has(txn.id)).toBe(false);
    expect(sum(find({}).counted)).toBe(all - txn.amount / 2);
    const row = found.rows.find((r) => r.id === txn.id)!;
    expect(sum(countedFor([row], found.counted, lookups()))).toBe(txn.amount / 2);
  });

  it('find what is on someone, and what you shared with them by their name', () => {
    const txn = groceries();
    sharePurchase(txn.id, equally(SAM, PRIYA));
    const theirs = find({ tagIds: [SAM.id] });
    expect(theirs.rows.map((r) => r.id)).toEqual([txn.id]);
    expect(sum(theirs.counted)).toBe(partsOf(txn.id)[1]!.amount);
    const row = describeTransaction(theirs.rows[0]!, lookups(), false, theirs.partial.get(txn.id));
    expect(row.subtitle).toMatch(/^Sam Rivera's share of /);
    expect(find({ text: 'priya' }).rows.map((r) => r.id)).toEqual([txn.id]);
  });
});

describe('categories and tags', () => {
  it('go on your own part, one by one or many at once', () => {
    const txn = groceries();
    change(txn.id, { reviewed: false });
    sharePurchase(txn.id, equally(SAM), false);
    pickCategory(now(txn.id), 'cat_dining', lookups());
    expect(partsOf(txn.id).map((p) => p.categoryId)).toEqual(['cat_dining', 'cat_transfer']);
    expect(now(txn.id).reviewed).toBe(true);

    change(txn.id, { reviewed: false });
    const { patches, skipped } = planBulk(
      [now(txn.id)],
      { type: 'category', categoryId: 'cat_travel' },
      lookups(),
    );
    expect(skipped).toBe(0);
    expect([...patches]).toEqual([
      [partsOf(txn.id)[0]!.id, { categoryId: 'cat_travel', reviewed: true }],
      [txn.id, { reviewed: true }],
    ]);
  });

  it('let a split give one part to someone, and leave the others in your categories', () => {
    const txn = groceries();
    const total = Math.abs(txn.amount);
    const { lines } = resolveHandSplit(
      txn,
      [
        { id: 'a', text: '', categoryId: 'cat_groceries', note: '' },
        { id: 'b', text: '1.00', categoryId: 'cat_dining', note: '' },
        { id: 'c', text: '2.00', categoryId: null, note: 'Shampoo', person: SAM.id },
      ],
      'amount',
      { nameOf: () => 'Sam', othersCategoryId: 'cat_transfer' },
    );
    expect(splitTransaction(txn.id, lines!)).toBeNull();
    const shared = lookups().shared.purchases.get(txn.id)!;
    expect(shared.mine.map((t) => t.amount)).toEqual([-(total - 300), -100]);
    expect(shared.others).toMatchObject([{ person: SAM.id, part: { amount: -200 } }]);
    // Dividing it in another way would lose the two categories, so the whole is asked again.
    expect(changeShare(txn.id, equally(SAM))).toBeNull();
    expect(partsOf(txn.id)).toHaveLength(2);
  });
});

it('spending counts your part only, and no payment back is income', () => {
  const month = { from: '2026-10-01', to: TODAY, currency: 'USD' };
  const totals = () =>
    summarizeSpending(getFinance().transactions, lookups().treatment, {
      ...month,
      rates: getFinance().fxRates,
    });
  const txn = purchase((t) => t.categoryId === 'cat_groceries' && t.date >= month.from);
  const before = totals();
  sharePurchase(txn.id, equally(SAM));
  const theirs = -partsOf(txn.id)[1]!.amount;
  const paid = incoming('in1', 'Zelle from SAM RIVERA', theirs, TODAY);
  putOnAccount(paid.id, SAM.id);
  expect(totals().spending).toBe(before.spending - theirs);
  expect(totals().income).toBe(before.income);
});

it('an exported file names shared costs as such', () => {
  const txn = groceries();
  sharePurchase(txn.id, equally(SAM));
  const text = transactionsCsv(partsOf(txn.id), getFinance(), lookups(), 'USD');
  const [, mine, theirs] = text.split('\r\n');
  expect(mine).not.toContain('Shared cost');
  expect(theirs).toContain('Shared cost');
  expect(theirs).toContain('Sam Rivera');
});

describe('alerts from a backend that compares parts', () => {
  const alert = (transactionId: string): Alert => ({
    id: `alr_${transactionId}`,
    type: 'duplicate',
    transactionId,
    recurringId: null,
    message: 'Charged twice',
    amount: 1,
    currency: 'USD',
    dismissedAt: null,
    createdAt: '2026-11-05T00:00:00.000Z',
  });
  const shown = (id: string) =>
    realAlerts([alert(id)], getFinance().transactions, lookups().transactionsById).length;

  it('leave out two equal parts of one purchase, and keep a real double charge', () => {
    const txn = groceries();
    expect(shown(txn.id)).toBe(1);
    sharePurchase(txn.id, equally(SAM));
    expect(shown(partsOf(txn.id)[1]!.id)).toBe(0);
    // The same charge a second time, divided the same way.
    const again = incoming('again', txn.rawName, txn.amount, txn.date);
    change(again.id, { accountId: txn.accountId, categoryId: txn.categoryId });
    sharePurchase(again.id, equally(SAM));
    expect(shown(partsOf(txn.id)[1]!.id)).toBe(1);
  });
});

it('the calendar shows a shared charge once, as the bank took it', () => {
  const txn = groceries();
  const item: RecurringItem = { ...getFinance().recurring[0]!, id: 'rec_x', nextDueDate: null };
  change(txn.id, { recurringId: 'rec_x', date: TODAY });
  sharePurchase(txn.id, equally(SAM));
  expect(partsOf(txn.id)[0]!.recurringId).toBe('rec_x');
  const charges = billCharges([item], getFinance().transactions);
  const days = calendarDays([item], charges, TODAY, 1);
  const entries = days.flatMap((d) => d.entries);
  expect(entries.map((e) => e.amount)).toEqual([txn.amount]);
});
