import { describe, expect, it } from 'vitest';
import {
  buildRecap,
  buildSplitChildren,
  buildTreatmentContext,
  cameBack,
  countsUnder,
  cumulativeDailySpending,
  DEFAULT_MONEY_POLICIES,
  estimateCashBack,
  gatheredCashBack,
  indexMoneyBack,
  likelyPurchases,
  mergeCashBackRates,
  moneyBackByPurchase,
  NO_SHARING,
  planMoneyBack,
  reportTreatment,
  settleCredit,
  sharedCosts,
  shareLines,
  sharesToMake,
  dividedLike,
  spendingAmount,
  stillExpected,
  summarizeSpending,
  unlinkMoneyBack,
  type CardRewards,
  type FinanceDataset,
  type MoneyBack,
  type MoneyPolicies,
  type ShareSplit,
  type Tag,
  type Transaction,
} from '../src';
import { CATEGORIES, linkOf, txn } from './fixtures';

const CARD = 'acc_card';
let seq = 0;

const back = (over: Partial<MoneyBack>): MoneyBack => ({
  id: `mb${(seq += 1)}`,
  purchaseId: null,
  creditId: null,
  kind: 'offer',
  status: 'auto',
  amount: 1000,
  currency: 'USD',
  matchScore: null,
  matchedBy: 'matcher',
  createdAt: '2026-12-05T00:00:00.000Z',
  updatedAt: '2026-12-05T00:00:00.000Z',
  ...over,
});
const bought = (over: Partial<Transaction> = {}): Transaction =>
  txn({
    amount: -6000,
    accountId: CARD,
    date: '2026-11-28',
    name: 'Amazon',
    rawName: 'AMAZON.COM*AB12 SEATTLE WA',
    categoryId: 'cat_shopping',
    ...over,
  });
const credit = (over: Partial<Transaction> = {}): Transaction =>
  txn({
    amount: 1000,
    accountId: CARD,
    date: '2026-12-10',
    name: 'Amazon Offer Credit',
    rawName: 'AMEX OFFER AMAZON CREDIT',
    ...over,
  });

const context = (
  transactions: Transaction[],
  moneyBack: MoneyBack[],
  over: Partial<MoneyPolicies> = {},
  cardRewards?: Record<string, CardRewards>,
) =>
  buildTreatmentContext({ ...DEFAULT_MONEY_POLICIES, ...over }, CATEGORIES, [], {
    moneyBack,
    transactions,
    ...(cardRewards ? { cardRewards } : {}),
  });
const month = (transactions: Transaction[], ctx: ReturnType<typeof context>, m: string) =>
  summarizeSpending(transactions, ctx, {
    from: `${m}-01`,
    to: `${m}-31`,
    currency: 'USD',
    rates: [],
  });

describe('counting money that came back', () => {
  it('lowers the purchase in its own month and category, and is no income', () => {
    const p = bought();
    const c = credit();
    const list = [p, c];
    const ctx = context(list, [back({ purchaseId: p.id, creditId: c.id })]);
    expect(reportTreatment(c, ctx)).toEqual({ kind: 'spending', reason: 'money_back' });
    expect(countsUnder(c, ctx)).toEqual({
      date: '2026-11-28',
      categoryId: 'cat_shopping',
      amount: 1000,
    });
    expect(spendingAmount(c, ctx)).toBe(-1000);
    const november = month(list, ctx, '2026-11');
    expect(november.spending).toBe(5000);
    expect(november.byCategory).toEqual({ cat_shopping: 5000 });
    const december = month(list, ctx, '2026-12');
    expect(december).toMatchObject({ spending: 0, income: 0 });
    const days = cumulativeDailySpending(list, ctx, {
      from: '2026-11-01',
      to: '2026-11-30',
      days: 30,
      currency: 'USD',
      rates: [],
    });
    expect(days.at(-1)).toBe(5000);
  });

  it('counts as before while nothing ties it to a purchase', () => {
    const p = bought();
    const c = credit();
    const list = [p, c];
    for (const rows of [
      [],
      [back({ purchaseId: p.id, creditId: c.id, status: 'suggested' })],
      [back({ purchaseId: p.id, creditId: c.id, status: 'rejected' })],
      [back({ creditId: c.id, status: 'rejected' })],
      [back({ purchaseId: p.id, status: 'expected' })],
      // Its purchase is not here.
      [back({ purchaseId: 'gone', creditId: c.id })],
    ]) {
      const ctx = context(list, rows);
      expect(reportTreatment(c, ctx)).toEqual({ kind: 'income', reason: 'income' });
      expect(month(list, ctx, '2026-11').spending).toBe(6000);
      expect(month(list, ctx, '2026-12').income).toBe(1000);
    }
  });

  it('stays out of reports with a purchase that is in none', () => {
    const p = bought({ excluded: true });
    const c = credit();
    const ctx = context([p, c], [back({ purchaseId: p.id, creditId: c.id })]);
    expect(reportTreatment(c, ctx)).toEqual({ kind: 'excluded', reason: 'money_back' });
  });

  it('comes off the biggest line of a split purchase, and a split refund off the same lines', () => {
    const { parent, children } = buildSplitChildren(
      bought(),
      [
        { amount: -2000, categoryId: 'cat_groceries' },
        { amount: -4000, categoryId: 'cat_shopping' },
      ],
      (i) => `line${i}`,
      '2026-11-28T00:00:00.000Z',
    );
    const offer = credit();
    const refund = buildSplitChildren(
      credit({ amount: 3000, id: 'whole_refund' }),
      [
        { amount: 1000, categoryId: 'cat_groceries' },
        { amount: 2000, categoryId: 'cat_shopping' },
      ],
      (i) => `back${i}`,
      '2026-12-10T00:00:00.000Z',
    );
    const list = [parent, ...children, offer, refund.parent, ...refund.children];
    const ctx = context(list, [
      back({ purchaseId: parent.id, creditId: offer.id }),
      back({ purchaseId: parent.id, creditId: refund.parent.id, kind: 'refund', amount: 3000 }),
    ]);
    expect(month(list, ctx, '2026-11').byCategory).toEqual({
      cat_groceries: 1000,
      cat_shopping: 1000,
    });
    expect(month(list, ctx, '2026-12')).toMatchObject({ spending: 0, income: 0 });
  });

  it('shows what the biggest purchases cost in a recap', () => {
    const p = bought();
    const other = bought({ amount: -5500, name: 'Target' });
    const c = credit();
    const data = {
      transactions: [p, other, c],
      accounts: [],
      categories: CATEGORIES,
      balanceHistory: [],
      fxRates: [],
    } as unknown as FinanceDataset;
    const ctx = context(data.transactions, [back({ purchaseId: p.id, creditId: c.id })]);
    const recap = buildRecap(data, {
      period: { kind: 'monthly', start: '2026-11-01', end: '2026-11-30' },
      currency: 'USD',
      ctx,
    });
    expect(recap.spending).toBe(10500);
    expect(recap.biggestTransactions).toEqual([
      { transactionId: other.id, amount: 5500 },
      { transactionId: p.id, amount: 5000 },
    ]);
  });
});

describe('cash back', () => {
  const card: CardRewards = {
    rates: [{ categoryId: 'cat_shopping', percent: '3', yearlyLimit: 10000 }],
    rest: '1',
    since: '2026-11-01',
  };
  const rewards = { [CARD]: card };

  it('goes by the rate of the category up to the yearly limit, then by the rest', () => {
    const early = bought({ date: '2026-10-05', amount: -5000 });
    const p = bought();
    const later = bought({ date: '2026-11-29', amount: -2000 });
    const food = bought({ amount: -1000, categoryId: 'cat_groceries' });
    const next = bought({ date: '2027-01-02' });
    const elsewhere = bought({ accountId: 'acc_checking' });
    const estimates = estimateCashBack([next, later, p, early, food, elsewhere], rewards);
    // $50.00 were used up in October, so $50.00 of the $60.00 earn 3% and $10.00 earn 1%.
    expect(Object.fromEntries(estimates)).toEqual({
      [p.id]: 160,
      [later.id]: 20,
      [food.id]: 10,
      [next.id]: 180,
    });
  });

  it('goes down with a refund and not with an offer', () => {
    const p = bought();
    const offer = credit();
    const refund = credit({ amount: 2000 });
    const of = (kind: MoneyBack['kind'], c: Transaction) =>
      estimateCashBack([p, c], rewards, {
        moneyBack: [back({ purchaseId: p.id, creditId: c.id, kind, amount: c.amount })],
      }).get(p.id);
    expect(of('offer', offer)).toBe(180);
    expect(of('refund', refund)).toBe(120);
  });

  it('lowers spending only when that is switched on, and is no income once taken out', () => {
    const p = bought();
    const out = credit({ amount: 2500, name: 'Cash Back Redemption' });
    const list = [p, out];
    const rows = [back({ creditId: out.id, kind: 'cash_back', amount: 2500 })];
    const off = context(list, rows, {}, rewards);
    expect(month(list, off, '2026-11').spending).toBe(6000);
    expect(month(list, off, '2026-12').income).toBe(0);
    const on = context(list, rows, { cashBack: 'reduce_category' }, rewards);
    expect(month(list, on, '2026-11')).toMatchObject({
      spending: 5820,
      byCategory: { cat_shopping: 5820 },
    });
    expect(month(list, on, '2026-12').income).toBe(0);
    expect(gatheredCashBack(CARD, card, estimateCashBack(list, rewards), list, rows)).toMatchObject(
      { earned: 180, redeemed: 2500, left: -2320 },
    );
  });
});

describe('finding the purchase', () => {
  const plan = (
    transactions: Transaction[],
    moneyBack: MoneyBack[] = [],
    cardRewards?: Record<string, CardRewards>,
  ) =>
    planMoneyBack({
      transactions,
      accounts: [
        { id: CARD, type: 'credit_card' },
        { id: 'acc_checking', type: 'checking' },
      ],
      categories: CATEGORIES,
      moneyBack,
      today: '2026-12-20',
      ...(cardRewards ? { cardRewards } : {}),
    }).map((p) => [p.status, p.kind, p.purchaseId]);

  it('links the only purchase at the shop that the text names', () => {
    const p = bought();
    const others = [
      bought({ name: 'Target' }),
      bought({ accountId: 'acc_checking' }),
      bought({ date: '2026-08-01' }),
      bought({ date: '2026-12-15' }),
      bought({ amount: -900 }),
      bought({ pending: true }),
    ];
    expect(plan([p, ...others, credit()])).toEqual([['auto', 'offer', p.id]]);
  });

  it('needs every word of a name, and a card company is no shop', () => {
    const foods = bought({ name: 'Whole Foods Market' });
    const fee = bought({ name: 'American Express', amount: -9500 });
    const c = credit({ name: 'Credit', rawName: 'AMERICAN EXPRESS WHOLE LIFE OFFER' });
    expect(plan([foods, fee, c]).every(([status]) => status === 'suggested')).toBe(true);
    const named = credit({ name: 'Credit', rawName: 'WHOLEFDS #1 WHOLE FOODS OFFER' });
    expect(plan([foods, fee, named])).toEqual([['auto', 'offer', foods.id]]);
  });

  it('asks when several could be it, except for a refund of all of one', () => {
    const a = bought();
    const b = bought({ amount: -2500, date: '2026-12-01' });
    expect(plan([a, b, credit()])).toEqual([
      ['suggested', 'offer', b.id],
      ['suggested', 'offer', a.id],
    ]);
    const refund = credit({ amount: 2500, name: 'Amazon', rawName: 'AMAZON.COM AMZN' });
    expect(plan([a, b, refund])).toEqual([['auto', 'refund', b.id]]);
  });

  it('asks about a credit on a card that names no shop, but not about other money', () => {
    const p = bought();
    const c = credit({ name: 'Statement Credit', rawName: 'STATEMENT CREDIT' });
    expect(plan([p, c])).toEqual([['suggested', 'offer', p.id]]);
    const checking = bought({ accountId: 'acc_checking' });
    for (const over of [
      { name: 'Paycheck', rawName: 'ACH CREDIT PAYROLL' },
      { name: 'Zelle from Tom', rawName: 'ZELLE FROM TOM REFUND' },
      { name: 'Interest', rawName: 'INTEREST PAID' },
    ])
      expect(plan([checking, credit({ accountId: 'acc_checking', ...over })])).toEqual([]);
    const paid = credit({ name: 'Payment', rawName: 'ONLINE PAYMENT - THANK YOU' });
    expect(plan([p, paid])).toEqual([]);
  });

  it('never gives a purchase more than it cost', () => {
    const p = bought({ amount: -1500 });
    const first = credit({ date: '2026-12-01' });
    const second = credit({ date: '2026-12-02' });
    expect(plan([p, second, first])).toEqual([['auto', 'offer', p.id]]);
  });

  it('leaves alone what you answered, and asks nothing twice', () => {
    const p = bought();
    const c = credit();
    expect(plan([p, c], [back({ purchaseId: p.id, creditId: c.id, status: 'rejected' })])).toEqual(
      [],
    );
    expect(plan([p, c], [back({ creditId: c.id, status: 'rejected' })])).toEqual([]);
    expect(plan([p, c], [back({ purchaseId: p.id, creditId: c.id })])).toEqual([]);
    const unnamed = credit({ name: 'Statement Credit', rawName: 'STATEMENT CREDIT' });
    const asked = back({ purchaseId: p.id, creditId: unnamed.id, status: 'suggested' });
    expect(plan([p, unnamed], [asked])).toEqual([]);
    expect(plan([p, { ...unnamed, reviewed: true }])).toEqual([]);
    const income = credit({
      categoryId: 'cat_paycheck',
      categorySource: 'user',
      userEditedFields: ['categoryId'],
    });
    expect(CATEGORIES.find((x) => x.id === 'cat_paycheck')?.kind).toBe('income');
    expect(plan([p, income])).toEqual([]);
  });

  it('knows the money you said would come', () => {
    const p = bought({ name: 'Corner Market' });
    const other = bought({ name: 'Target' });
    const c = credit({ name: 'Statement Credit', rawName: 'STATEMENT CREDIT' });
    const waited = back({ purchaseId: p.id, status: 'expected', kind: 'offer' });
    const planned = planMoneyBack({
      transactions: [p, other, c],
      accounts: [{ id: CARD, type: 'credit_card' }],
      categories: CATEGORIES,
      moneyBack: [waited],
      today: '2026-12-20',
    });
    expect(planned).toMatchObject([
      { expectedId: waited.id, purchaseId: p.id, creditId: c.id, status: 'auto' },
    ]);
  });

  it('takes cash back out of a card that has rates, and asks nothing about it elsewhere', () => {
    const p = bought();
    const c = credit({ name: 'Cash Back Redemption', rawName: 'REWARDS CASH BACK REDEMPTION' });
    expect(plan([p, c])).toEqual([]);
    expect(plan([p, c], [], { [CARD]: { rates: [], rest: '1', since: '2026-01-01' } })).toEqual([
      ['auto', 'cash_back', null],
    ]);
  });

  it('leaves transfers between your accounts alone', () => {
    const p = bought();
    const c = credit();
    linkOf(txn({ amount: -1000 }), c, 'transfer');
    expect(plan([p, c])).toEqual([]);
  });

  it('lists every purchase it could be for, the ones it names first', () => {
    const p = bought({ date: '2026-10-01' });
    const other = bought({ name: 'Target' });
    const c = credit();
    const likely = likelyPurchases(c, [other, p, c], CATEGORIES, indexMoneyBack([]));
    expect(likely.map((l) => [l.txn.id, l.named])).toEqual([
      [p.id, true],
      [other.id, false],
    ]);
  });
});

it('adds up what came back and what is expected', () => {
  const p = bought();
  const c = credit({ amount: 1200 });
  const rows = [
    back({ purchaseId: p.id, creditId: c.id }),
    back({ purchaseId: p.id, status: 'expected', amount: 500 }),
    back({ purchaseId: p.id, creditId: 'x', status: 'suggested' }),
  ];
  expect(cameBack(p.id, indexMoneyBack(rows))).toEqual({ back: 1000, expected: 500 });
  // The bank changed the amount since.
  const entries = new Map([p, c].map((t) => [t.id, t]));
  expect(cameBack(p.id, indexMoneyBack(rows, entries))).toEqual({ back: 1200, expected: 500 });
});

describe('money you said would come', () => {
  const NOW = '2026-12-12T00:00:00.000Z';
  const waiting = (purchase: Transaction, over: Partial<MoneyBack> = {}) =>
    back({
      purchaseId: purchase.id,
      status: 'expected',
      matchedBy: 'user',
      createdAt: '2026-11-28T00:00:00.000Z',
      ...over,
    });
  const planned = (transactions: Transaction[], rows: MoneyBack[]) =>
    planMoneyBack({
      transactions,
      accounts: [{ id: CARD, type: 'credit_card' }],
      categories: CATEGORIES,
      moneyBack: rows,
      today: '2026-12-12',
    });

  it('is still to come when a refund of another amount arrives', () => {
    const p = bought();
    const refund = credit({ amount: 2500, name: 'Amazon', rawName: 'AMAZON.COM REFUND' });
    const rows = [waiting(p)];
    expect(planned([p, refund], rows)).toMatchObject([
      { expectedId: null, purchaseId: p.id, kind: 'refund', status: 'auto', amount: 2500 },
    ]);
    const settled = settleCredit(refund, { purchaseId: p.id }, rows, { id: 'new', now: NOW });
    expect(settled).toMatchObject({ row: { id: 'new', kind: 'refund' }, gone: [], arrived: null });

    // The one it was about is known by its amount alone.
    const offer = credit({ name: 'Statement credit', rawName: 'STATEMENT CREDIT' });
    expect(planned([p, refund, offer], rows)).toMatchObject([
      { creditId: refund.id, expectedId: null },
      { creditId: offer.id, expectedId: rows[0]!.id, kind: 'offer', status: 'auto' },
    ]);
  });

  it('is expected again from the same day once the two are unlinked', () => {
    const p = bought();
    const c = credit();
    const [row] = [waiting(p)];
    const linked = settleCredit(c, { purchaseId: p.id }, [row], { id: 'new', now: NOW }).row;
    expect(linked).toMatchObject({ id: row.id, status: 'confirmed', expectedAmount: 1000 });
    const [refused, again] = unlinkMoneyBack(linked, NOW);
    expect(refused).toMatchObject({ id: row.id, status: 'rejected', expectedAmount: null });
    expect(again).toMatchObject({
      purchaseId: p.id,
      creditId: null,
      status: 'expected',
      amount: 1000,
      createdAt: row.createdAt,
    });
    expect(again!.id).not.toBe(row.id);
    // It is never expected twice, and a match nobody waited for leaves nothing behind.
    expect(stillExpected(refused!, NOW)).toEqual([]);
    expect(unlinkMoneyBack(back({ purchaseId: p.id, creditId: c.id }), NOW)).toHaveLength(1);
  });

  it('goes back to its purchase when the entry is moved to another one', () => {
    const p = bought();
    const other = bought({ name: 'Target', rawName: 'TARGET 12' });
    const c = credit();
    const row = back({ purchaseId: p.id, creditId: c.id, expectedAmount: 1000 });
    const moved = settleCredit(c, { purchaseId: other.id }, [row], { id: 'new', now: NOW });
    expect(moved.row).toMatchObject({ purchaseId: other.id, expectedAmount: null });
    expect(moved.refused).toMatchObject([
      { id: row.id, status: 'rejected' },
      { purchaseId: p.id, status: 'expected', amount: 1000 },
    ]);
    // The same answer again uses up no second amount of the same size.
    const twin = waiting(p);
    const same = settleCredit(c, { purchaseId: p.id }, [row, twin], { id: 'new', now: NOW });
    expect(same).toMatchObject({ row: { id: row.id, expectedAmount: 1000 }, gone: [] });
  });
});

it('says what came back for a purchase the way the totals count it', () => {
  const p = bought();
  const rows = (c: Transaction) => [back({ purchaseId: p.id, creditId: c.id })];
  const came = (c: Transaction) =>
    moneyBackByPurchase([c], context([p, c], rows(c))).get(p.id) ?? 0;
  expect(came(credit())).toBe(1000);
  expect(came(credit({ excluded: true }))).toBe(0);
  expect(came(credit({ kind: 'transfer' }))).toBe(0);
});

it('keeps the rate of a category that is merged into another', () => {
  const rewards = (...rates: [string, string][]): Record<string, CardRewards> => ({
    [CARD]: {
      rates: rates.map(([categoryId, percent]) => ({ categoryId, percent })),
      since: '2026-01-01',
    },
  });
  const merged = (r: Record<string, CardRewards>) =>
    mergeCashBackRates(r, 'cat_coffee', 'cat_dining');
  expect(merged(rewards(['cat_coffee', '4']))).toEqual(rewards(['cat_dining', '4']));
  expect(merged(rewards(['cat_coffee', '4'], ['cat_dining', '2']))).toEqual(
    rewards(['cat_dining', '2']),
  );
  const others = rewards(['cat_groceries', '3']);
  expect(merged(others)).toBe(others);
  expect(mergeCashBackRates(undefined, 'cat_coffee', 'cat_dining')).toBeUndefined();
});

describe('a purchase shared with friends', () => {
  const TOM = 'tag_person_tom';
  const TAGS: Tag[] = [{ id: TOM, name: 'Tom', color: 'c2' }];
  const divided = (whole: Transaction, split: ShareSplit) => {
    const { parent, children } = buildSplitChildren(
      whole,
      shareLines(whole, split, { nameOf: () => 'Tom', othersCategoryId: null }),
      (i) => `${whole.id}_${i}`,
      whole.createdAt,
    );
    return [parent, ...children];
  };

  it('gives friends their part of a refund, and none of an offer', () => {
    const p = divided(bought(), { mine: 1, others: [{ person: TOM, weight: 1 }] });
    const c = credit();
    const list = [...p, c];
    const made = (kind: MoneyBack['kind'], today = '2026-12-12') =>
      sharesToMake(
        list,
        NO_SHARING,
        sharedCosts(list, TAGS),
        context(list, [back({ purchaseId: p[0]!.id, creditId: c.id, kind })]),
        today,
      ).shares.map((s) => [s.txn.id, s.split]);
    expect(made('refund')).toEqual([[c.id, { mine: 1, others: [{ person: TOM, weight: 1 }] }]]);
    expect(made('offer')).toEqual([]);
    expect(made('refund', '2027-03-01')).toEqual([]);
  });

  it('knows a refund that was divided because its purchase was', () => {
    const half: ShareSplit = { mine: 1, others: [{ person: TOM, weight: 1 }] };
    const like = (refund: Transaction[], purchase: Transaction[]) => {
      const { purchases } = sharedCosts([...refund, ...purchase], TAGS);
      return dividedLike(purchases.get(refund[0]!.id), purchases.get(purchase[0]!.id));
    };
    const p = divided(bought(), half);
    // An odd cent is yours in both.
    expect(like(divided(credit({ amount: 2501 }), half), p)).toBe(true);
    const mostly: ShareSplit = { mine: 3, others: [{ person: TOM, weight: 1 }] };
    expect(like(divided(credit({ amount: 2500 }), mostly), p)).toBe(false);
    expect(like([credit()], p)).toBe(false);
    expect(like(divided(credit(), half), [bought()])).toBe(false);
  });

  it('counts your part of both under your part of the purchase', () => {
    const half: ShareSplit = { mine: 1, others: [{ person: TOM, weight: 1 }] };
    const p = divided(bought(), half);
    const c = divided(credit({ amount: 2000 }), half);
    const offer = credit();
    const list = [...p, ...c, offer];
    const ctx = context(list, [
      back({ purchaseId: p[0]!.id, creditId: c[0]!.id, kind: 'refund', amount: 2000 }),
      back({ purchaseId: p[0]!.id, creditId: offer.id }),
    ]);
    // $30.00 of $60.00, less $10.00 of the $20.00 refund, less the whole offer.
    expect(month(list, ctx, '2026-11').byCategory).toEqual({ cat_shopping: 1000 });
    expect(sharedCosts(list, TAGS).accounts.get(TOM)!.owes.get('USD')).toBe(2000);
  });
});
