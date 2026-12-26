import { describe, expect, it } from 'vitest';
import {
  asMine,
  billParts,
  buildSplitChildren,
  buildTreatmentContext,
  DEFAULT_MONEY_POLICIES,
  divide,
  NO_SHARING,
  paybackFrom,
  payerName,
  personOn,
  reportTreatment,
  ruleFor,
  sharedCosts,
  shareLines,
  sharesToMake,
  shopKey,
  shopsShared,
  smallestWeights,
  splitOf,
  summarizeSpending,
  whyNotShared,
  type RecurringItem,
  type Sharing,
  type SharingRule,
  type ShareSplit,
  type Tag,
  type Transaction,
} from '../src';
import { CATEGORIES, txn } from './fixtures';

const PRIYA = 'tag_person_priya';
const TOM = 'tag_person_tom';
const TAGS: Tag[] = [
  { id: 'tag_trip', name: 'Trip', color: 'c3' },
  { id: TOM, name: 'Tom', color: 'c2' },
  { id: PRIYA, name: 'Priya Nair', color: 'c1' },
];
const names: Record<string, string> = { [PRIYA]: 'Priya Nair', [TOM]: 'Tom' };
const thirds: ShareSplit = {
  mine: 1,
  others: [
    { person: PRIYA, weight: 1 },
    { person: TOM, weight: 1 },
  ],
};
const halfTom: ShareSplit = { mine: 1, others: [{ person: TOM, weight: 1 }] };
const ctx = buildTreatmentContext(DEFAULT_MONEY_POLICIES, CATEGORIES, []);

/** A purchase and its parts, as the app stores a shared one. */
function shared(whole: Transaction, split: ShareSplit): Transaction[] {
  const lines = shareLines(whole, split, {
    nameOf: (id) => names[id] ?? id,
    othersCategoryId: null,
  });
  const { parent, children } = buildSplitChildren(
    whole,
    lines,
    (i) => `${whole.id}_${i + 1}`,
    whole.createdAt,
  );
  return [parent, ...children];
}

const rule = (over: Partial<SharingRule>): SharingRule => ({
  id: 'r1',
  on: 'shop',
  match: 'Corner Market',
  split: thirds,
  since: '2026-10-01',
  ...over,
});
const sharing = (over: Partial<Sharing>): Sharing => ({ ...NO_SHARING, ...over });

describe('dividing a purchase', () => {
  it('gives the odd cents to you', () => {
    expect(divide(-10_000, thirds)).toEqual({
      mine: -3_334,
      others: [
        { person: PRIYA, amount: -3_333 },
        { person: TOM, amount: -3_333 },
      ],
    });
  });

  it('keeps the sign of a refund and follows percentages', () => {
    const d = divide(2_000, { mine: 70, others: [{ person: TOM, weight: 30 }] });
    expect(d).toEqual({ mine: 1_400, others: [{ person: TOM, amount: 600 }] });
  });

  it('counts only your part as spending', () => {
    const whole = txn({ amount: -10_000, name: 'Corner Market', categoryId: 'cat_shopping' });
    const all = shared(whole, thirds);
    const s = summarizeSpending(all, ctx, {
      from: '2026-10-01',
      to: '2026-10-31',
      currency: 'USD',
      rates: [],
    });
    expect(s.spending).toBe(3_334);
    expect(s.income).toBe(0);
    expect(all[2]).toMatchObject({
      name: "Priya Nair's share of Corner Market",
      kind: 'transfer',
      tagIds: [PRIYA],
      amount: -3_333,
    });
  });

  it('leaves out parts that come to nothing', () => {
    const whole = txn({ amount: -900 });
    const lines = shareLines(
      whole,
      { mine: 0, others: [{ person: TOM, weight: 1 }] },
      { nameOf: () => 'Tom', othersCategoryId: 'cat_transfer' },
    );
    expect(lines).toEqual([
      {
        amount: -900,
        categoryId: 'cat_transfer',
        name: "Tom's share of Test",
        kind: 'transfer',
        tagIds: [TOM],
      },
    ]);
  });

  it('keeps what your part says when it is divided again', () => {
    const lines = shareLines(txn({ amount: -900, categoryId: 'cat_shopping' }), halfTom, {
      nameOf: () => 'Tom',
      othersCategoryId: null,
      mine: { categoryId: 'cat_household', tagIds: ['tag_trip'], notes: 'Soap' },
    });
    expect(lines[0]).toEqual({
      amount: -450,
      categoryId: 'cat_household',
      tagIds: ['tag_trip'],
      notes: 'Soap',
    });
  });

  it('writes the same choice the same way, however it was given', () => {
    expect(smallestWeights([7000, 3000])).toEqual([7, 3]);
    expect(smallestWeights([50, 50])).toEqual([1, 1]);
    expect(smallestWeights([0, 1250])).toEqual([0, 1]);
    // Nothing to divide by, and amounts with nothing in common, stay.
    expect(smallestWeights([0, 0])).toEqual([0, 0]);
    expect(smallestWeights([1234, 567])).toEqual([1234, 567]);
  });

  it('says why something cannot be shared', () => {
    expect(whyNotShared(txn({ amount: -500 }))).toBeNull();
    expect(whyNotShared(txn({ amount: -500, pending: true }))).toBeNull();
    for (const over of [
      { splitParentId: 'x' },
      { isSplitParent: true },
      { transferLinkId: 'x' },
      { kind: 'card_payment' as const },
      { excluded: true },
      { amount: -1 },
    ])
      expect(whyNotShared(txn({ amount: -500, ...over }))).toEqual(expect.any(String));
  });
});

describe('who owes what', () => {
  it('adds their parts and takes off what they paid', () => {
    const market = txn({ id: 'market', amount: -10_000, date: '2026-10-10' });
    const power = txn({ id: 'power', amount: -8_000, date: '2026-10-12' });
    const paid = txn({
      id: 'paid',
      amount: 5_000,
      date: '2026-10-14',
      kind: 'transfer',
      tagIds: [TOM],
    });
    const costs = sharedCosts([...shared(market, thirds), ...shared(power, halfTom), paid], TAGS);
    const tom = costs.accounts.get(TOM)!;
    expect(tom.owes).toEqual(new Map([['USD', 3_333 + 4_000 - 5_000]]));
    expect(tom.entries.map((e) => [e.txn.id, e.whole?.id ?? null, e.change])).toEqual([
      ['paid', null, -5_000],
      ['power_2', 'power', 4_000],
      ['market_3', 'market', 3_333],
    ]);
    expect(costs.accounts.get(PRIYA)!.owes).toEqual(new Map([['USD', 3_333]]));
    expect(costs.purchases.get('market')).toMatchObject({ myAmount: -3_334 });
    expect([...costs.people.values()].map((t) => t.name)).toEqual(['Priya Nair', 'Tom']);
  });

  it('keeps currencies apart and drops one that is even', () => {
    const usd = txn({ id: 'usd', amount: -2_000, kind: 'transfer', tagIds: [TOM] });
    const back = txn({ id: 'back', amount: 2_000, kind: 'transfer', tagIds: [TOM] });
    const inr = txn({
      id: 'inr',
      amount: -90_000,
      currency: 'INR',
      kind: 'transfer',
      tagIds: [TOM],
    });
    const { accounts } = sharedCosts([usd, back, inr], TAGS);
    expect(accounts.get(TOM)!.owes).toEqual(new Map([['INR', 90_000]]));
  });

  it('goes below nothing when they paid too much', () => {
    const paid = txn({ amount: 700, kind: 'transfer', tagIds: [TOM] });
    expect(sharedCosts([paid], TAGS).accounts.get(TOM)!.owes.get('USD')).toBe(-700);
  });

  it('is empty without people, and an ordinary tag is nobody', () => {
    const t = txn({ amount: -500, kind: 'transfer', tagIds: ['tag_trip'] });
    expect(personOn(t)).toBeNull();
    expect(sharedCosts([t], [TAGS[0]!]).people.size).toBe(0);
    expect(sharedCosts([t], TAGS).accounts.get(TOM)!.entries).toHaveLength(0);
  });

  it('reads back how a purchase was divided', () => {
    const again = (amount: number, split: ShareSplit) =>
      splitOf(sharedCosts(shared(txn({ id: 'w', amount }), split), TAGS).purchases.get('w')!);
    expect(again(-10_000, thirds)).toEqual(thirds);
    const uneven = { mine: 65, others: [{ person: TOM, weight: 35 }] };
    expect(again(-9_999, uneven)).toEqual(uneven);
    // $12.50 of $80.00 belongs to that purchase only.
    expect(again(-8_000, { mine: 6_750, others: [{ person: TOM, weight: 1_250 }] })).toBeNull();
  });
});

describe('what is always shared', () => {
  const people = sharedCosts([], TAGS);
  const plan = (list: Transaction[], s: Partial<Sharing>, today = '2026-10-20') => {
    const { shares, done } = sharesToMake(list, sharing(s), people, ctx, today);
    return { ids: shares.map((x) => x.txn.id), shares, done };
  };
  const buy = (over: Partial<Transaction> & { id: string }) =>
    txn({ amount: -4_000, name: 'Corner Market', categoryId: 'cat_shopping', ...over });

  it('knows a shop whatever the branch number', () => {
    expect(shopKey('Corner Market #1204')).toBe(shopKey('CORNER  MARKET 88'));
    expect(shopKey("Trader Joe's")).toBe("trader joe's");
    expect(shopKey('1800')).toBe('1800');
  });

  it('puts the choice for a shop before the one for its card', () => {
    const card = rule({ id: 'card', on: 'account', match: 'acc_checking', split: halfTom });
    const shop = rule({ id: 'shop' });
    const t = buy({ id: 'a' });
    expect(ruleFor(t, [card, shop])?.id).toBe('shop');
    expect(ruleFor({ ...t, name: 'Cinema' }, [card, shop])?.id).toBe('card');
    expect(ruleFor({ ...t, name: 'Cinema', accountId: 'other' }, [card, shop])).toBeNull();
    expect(ruleFor({ ...t, date: '2026-09-30' }, [card, shop])).toBeNull();
  });

  it('takes new purchases and refunds, and nothing else', () => {
    const list = [
      buy({ id: 'new' }),
      buy({ id: 'refund', amount: 900 }),
      buy({ id: 'old', date: '2026-09-01' }),
      buy({ id: 'pending', pending: true }),
      buy({ id: 'mine' }),
      buy({ id: 'income', amount: 900, categoryId: 'cat_salary' }),
      buy({ id: 'elsewhere', name: 'Cinema' }),
      ...shared(buy({ id: 'done' }), halfTom),
    ];
    expect(plan(list, { rules: [rule({})], leftAlone: ['mine'] }).ids).toEqual(['new', 'refund']);
  });

  it('waits a day or two for a category', () => {
    const t = buy({ id: 'a', categoryId: null, createdAt: '2026-10-19T08:00:00.000Z' });
    expect(plan([t], { rules: [rule({})] }, '2026-10-20').ids).toEqual([]);
    expect(plan([t], { rules: [rule({})] }, '2026-10-21').ids).toEqual(['a']);
  });

  it('does nothing for someone who is no longer there', () => {
    const gone = rule({ split: { mine: 1, others: [{ person: 'tag_person_gone', weight: 1 }] } });
    expect(plan([buy({ id: 'a' })], { rules: [gone] }).ids).toEqual([]);
  });

  it('divides what was shared while pending once it posts', () => {
    const waiting = [
      { transactionId: 'still', split: halfTom },
      { transactionId: 'posted', split: halfTom },
      { transactionId: 'vanished', split: halfTom },
      { transactionId: 'split', split: halfTom },
    ];
    const list = [
      buy({ id: 'still', pending: true }),
      buy({ id: 'posted', name: 'Cinema' }),
      buy({ id: 'split', isSplitParent: true }),
    ];
    const { shares, done } = plan(list, { waiting });
    expect(shares).toEqual([{ txn: list[1], split: halfTom, waited: true }]);
    expect(done).toEqual(['split', 'vanished']);
  });
});

describe('your part of a shared bill', () => {
  const bill = (over: Partial<RecurringItem> = {}): RecurringItem => ({
    id: 'rec_rent',
    name: 'Parkside Apts',
    accountId: 'acc_checking',
    categoryId: 'cat_rent',
    merchantId: null,
    kind: 'bill',
    frequency: 'monthly',
    expectedAmount: -210_000,
    currency: 'USD',
    isVariable: false,
    lastDate: '2026-10-01',
    nextDueDate: '2026-11-01',
    status: 'active',
    decision: null,
    priceHistory: [],
    detectedBy: 'rule',
    aiConfidence: null,
    ...over,
  });
  const rules: SharingRule[] = [
    { id: 's1', on: 'shop', match: 'Parkside Apts', split: thirds, since: '2026-10-01' },
  ];
  const none = sharedCosts([], TAGS);
  const parts = (item: RecurringItem, use = rules, costs = none, list: Transaction[] = []) =>
    billParts([item], use, costs, list, '2026-10-20').get(item.id);

  it('divides it like its charges and leaves the others alone', () => {
    expect(parts(bill())).toBe(-70_000);
    expect(parts(bill(), [])).toBeUndefined();
    expect(parts(bill({ name: 'Gym' }))).toBeUndefined();
    const gym = bill({ id: 'rec_gym', name: 'Gym', expectedAmount: -3_000 });
    const items = asMine([bill(), gym], billParts([bill(), gym], rules, none, [], '2026-10-20'));
    expect(items.map((r) => r.expectedAmount)).toEqual([-70_000, -3_000]);
  });

  it('goes by the name on its charges when you called the bill something else', () => {
    const charge = txn({
      id: 'c',
      amount: -210_000,
      name: 'Parkside Apts',
      recurringId: 'rec_rent',
    });
    expect(parts(bill({ name: 'Rent' }))).toBeUndefined();
    expect(parts(bill({ name: 'Rent' }), rules, none, [charge])).toBe(-70_000);
  });

  it('never divides a paycheck that comes in on a shared account', () => {
    const joint: SharingRule[] = [
      { id: 's2', on: 'account', match: 'acc_checking', split: halfTom, since: '2026-10-01' },
    ];
    expect(parts(bill({ kind: 'income', expectedAmount: 300_000 }), joint)).toBeUndefined();
    expect(parts(bill(), joint)).toBe(-105_000);
  });

  it("takes an older backend's price, which is your part already, as it is", () => {
    const costs = sharedCosts(
      shared(txn({ id: 'r', amount: -210_000, name: 'Parkside Apts' }), thirds),
      TAGS,
    );
    expect(parts(bill({ expectedAmount: -70_000 }), rules, costs)).toBeUndefined();
  });
});

describe('asking only where something was shared before', () => {
  const visit = (id: string, date: string, over: Partial<Transaction> = {}) =>
    txn({ id, amount: -3_000, name: 'Corner Market 12', date, reviewed: true, ...over });
  const shops = (list: Transaction[]) => {
    const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date));
    return shopsShared(sorted, sharedCosts(sorted, TAGS));
  };

  it('remembers how the latest one was divided', () => {
    const found = shops([
      ...shared(visit('a', '2026-10-01'), halfTom),
      ...shared(visit('b', '2026-10-05'), thirds),
      visit('c', '2026-10-08'),
      txn({ id: 'x', amount: -500, name: 'Cinema', reviewed: true }),
    ]);
    expect([...found]).toEqual([['corner market', thirds]]);
  });

  it('stops asking after five in a row that were yours', () => {
    const own = (n: number) => visit(`own${n}`, `2026-10-1${n}`);
    const first = shared(visit('a', '2026-10-01'), halfTom);
    expect(shops([...first, ...[0, 1, 2, 3].map(own)]).size).toBe(1);
    expect(shops([...first, ...[0, 1, 2, 3, 4].map(own)]).size).toBe(0);
  });

  it('offers equal parts when the last amounts were for that purchase only', () => {
    const odd = { mine: 2_100, others: [{ person: TOM, weight: 900 }] };
    // 30% on the nose is a percentage; 31.17% is not.
    expect(shops(shared(visit('a', '2026-10-01'), odd)).get('corner market')).toEqual({
      mine: 70,
      others: [{ person: TOM, weight: 30 }],
    });
    const own = { mine: 2_065, others: [{ person: TOM, weight: 935 }] };
    expect(shops(shared(visit('a', '2026-10-01'), own)).get('corner market')).toEqual(halfTom);
  });
});

describe('knowing a payment from someone', () => {
  const owing = [
    ...shared(txn({ id: 'power', amount: -8_000, date: '2026-10-12' }), halfTom),
    ...shared(txn({ id: 'market', amount: -10_000, date: '2026-10-10' }), {
      mine: 1,
      others: [{ person: PRIYA, weight: 1 }],
    }),
  ];
  const costs = sharedCosts(owing, TAGS);
  const from = (rawName: string, amount: number, over: Partial<Transaction> = {}) =>
    txn({ amount, rawName, name: rawName, date: '2026-10-15', ...over });
  const ask = (t: Transaction, s: Partial<Sharing> = {}) => paybackFrom(t, costs, sharing(s));

  it('is sure of a full name that owes about that much', () => {
    expect(ask(from('ZELLE PAYMENT FROM PRIYA NAIR 0192', 5_000))).toEqual({
      person: PRIYA,
      sure: true,
    });
    expect(ask(from('Zelle from NAIR PRIYA', 2_000))).toEqual({ person: PRIYA, sure: true });
    // $55 for $50 owed is rounding up; $300 is something else.
    expect(ask(from('Zelle from PRIYA NAIR', 5_500))?.sure).toBe(true);
    expect(ask(from('Zelle from PRIYA NAIR', 30_000))).toEqual({ person: PRIYA, sure: false });
  });

  it('asks about a first name, then knows the name you confirmed', () => {
    const t = from('VENMO PAYMENT FROM TOM REYES', 4_000);
    expect(ask(t)).toEqual({ person: TOM, sure: false });
    expect(payerName(t.rawName)).toBe('tom reyes');
    expect(ask(t, { paysAs: { [TOM]: ['tom reyes'] } })).toEqual({ person: TOM, sure: true });
  });

  it('asks when the amount is exactly what one person owes', () => {
    expect(ask(from('VENMO CASHOUT', 4_000))).toEqual({ person: TOM, sure: false });
    expect(ask(from('VENMO CASHOUT', 4_100))).toBeNull();
    expect(ask(from('ACME PAYROLL', 4_000))).toBeNull();
  });

  it('leaves alone what is not a payment to you, or is settled by you', () => {
    const text = 'Zelle from PRIYA NAIR';
    expect(ask(from(text, -5_000))).toBeNull();
    expect(ask(from(text, 5_000, { categorySource: 'user' }))).toBeNull();
    expect(ask(from(text, 5_000, { userEditedFields: ['kind'] }))).toBeNull();
    expect(ask(from(text, 5_000, { kind: 'transfer', tagIds: [PRIYA] }))).toBeNull();
    const no = from(text, 5_000);
    expect(ask(no, { leftAlone: [no.id] })).toBeNull();
    // A pending payment can still change, so it waits for a yes or for posting.
    expect(ask(from(text, 5_000, { pending: true }))?.sure).toBe(false);
  });

  it('knows a payment from before anything was shared is for something else', () => {
    const text = 'Zelle from PRIYA NAIR';
    expect(ask(from(text, 5_000, { date: '2026-09-02' }))).toBeNull();
    // Paid the same evening; the purchase posted two days later.
    expect(ask(from(text, 5_000, { date: '2026-10-08' }))?.sure).toBe(true);
  });

  it('leaves alone what you checked off as yours', () => {
    expect(ask(from('Zelle from PRIYA NAIR', 5_000, { reviewed: true }))).toBeNull();
  });

  it('never takes a payment from someone who owes nothing', () => {
    const even = sharedCosts([], TAGS);
    expect(paybackFrom(from('Zelle from PRIYA NAIR', 5_000), even, NO_SHARING)).toBeNull();
  });

  it('keeps it out of income once it is theirs', () => {
    const paid = from('Zelle from PRIYA NAIR', 5_000, { kind: 'transfer', tagIds: [PRIYA] });
    expect(reportTreatment(paid, ctx).kind).toBe('excluded');
    expect(sharedCosts([...owing, paid], TAGS).accounts.get(PRIYA)!.owes.size).toBe(0);
  });

  it('finds the name in what banks write', () => {
    expect(payerName('Zelle payment from JANE DOE Conf# 0abc12def')).toBe('jane doe');
    expect(payerName('ZELLE FROM DOE JANE ON 12/20 REF # WFCT0ABC')).toBe('doe jane');
    expect(payerName('CASH APP*JANE DOE')).toBe('jane doe');
    expect(payerName('UPI/CR/412345678901/ASHA RAO/HDFC/asha@okbank')).toBe('asha rao');
    expect(payerName('VENMO CASHOUT 123')).toBeNull();
    expect(payerName('Online transfer from checking 1234')).toBeNull();
  });
});
