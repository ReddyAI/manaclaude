import { describe, expect, it } from 'vitest';
import {
  buildSplitChildren,
  farAboveUsual,
  indexMoneyBack,
  NO_SHARING,
  PERSON_TAG_PREFIX,
  reviewer,
  sharedCosts,
  shareLines,
  type AskAbout,
  type MoneyBack,
  type ReviewBooks,
  type Tag,
  type Transaction,
  type TransferLink,
} from '../src';
import { CATEGORIES, linkOf, txn } from './fixtures';

/** What the app asks about, and what it files by itself. Invented data only. */

const today = '2026-12-20';
const CARD = 'acc_card';
let seq = 0;
/** A new entry from the bank, sorted by a rule. */
const entry = (over: Partial<Transaction> = {}): Transaction =>
  txn({
    amount: -12_00,
    accountId: CARD,
    date: '2026-12-15',
    createdAt: `2026-12-15T10:00:${String((seq += 1) % 60).padStart(2, '0')}.000Z`,
    name: 'Corner Market',
    rawName: 'CORNER MARKET 12',
    categoryId: 'cat_shopping',
    categorySource: 'rule',
    reviewed: false,
    ...over,
  });

interface More {
  askAbout?: AskAbout;
  aiSorts?: boolean;
  links?: TransferLink[];
  moneyBack?: MoneyBack[];
  tags?: Tag[];
  sharing?: ReviewBooks['sharing'];
}
const books = (transactions: Transaction[], more: More = {}): ReviewBooks => ({
  transactions: [...transactions].sort((a, b) => b.date.localeCompare(a.date)),
  accounts: new Map([
    [CARD, { type: 'credit_card' }],
    ['acc_checking', { type: 'checking' }],
  ]),
  categories: new Map(CATEGORIES.map((c) => [c.id, c])),
  links: new Map((more.links ?? []).map((l) => [l.id, l])),
  shared: sharedCosts(transactions, more.tags ?? []),
  moneyBack: indexMoneyBack(more.moneyBack ?? []),
  sharing: more.sharing ?? NO_SHARING,
  ...(more.askAbout ? { askAbout: more.askAbout } : {}),
  aiSorts: more.aiSorts ?? true,
  today,
});
/** "filed", "waiting", "done" or why it is asked. */
const say = (t: Transaction, others: Transaction[] = [], more: More = {}): string => {
  const state = reviewer(books([t, ...others], more)).of(t);
  return state.state === 'ask' ? (state.question?.text ?? 'new') : state.state;
};

describe('what is filed by itself', () => {
  it('takes a rule, the bank, your own choice and an AI that is at least 90% sure', () => {
    for (const categorySource of ['rule', 'provider', 'import', 'user'] as const)
      expect(say(entry({ categorySource }))).toBe('filed');
    const ai = (aiCategoryConfidence: number) =>
      say(entry({ categorySource: 'ai', aiCategoryConfidence }));
    expect(ai(0.95)).toBe('filed');
    expect(ai(0.9)).toBe('filed');
    expect(ai(0.89)).toBe('The AI is only 89% sure of the category.');
    expect(ai(0)).toBe('The AI is not sure of the category.');
  });

  it('takes a fair guess where you kept the same category the last time', () => {
    const guess = (aiCategoryConfidence: number, over: Partial<Transaction> = {}) =>
      entry({ categorySource: 'ai', aiCategoryConfidence, ...over });
    const seen = (over: Partial<Transaction> = {}) =>
      entry({ date: '2026-11-02', reviewed: true, amount: -9_00, ...over });
    expect(say(guess(0.7), [seen()])).toBe('filed');
    expect(say(guess(0.59), [seen()])).toBe('The AI is only 59% sure of the category.');
    expect(say(guess(0.7), [seen({ reviewed: false })])).toMatch(/70% sure/);
    expect(say(guess(0.7), [seen({ name: 'Harbor Books' })])).toMatch(/70% sure/);
    // The last one counts, not any of them.
    const other = seen({ date: '2026-11-20', categoryId: 'cat_groceries' });
    expect(say(guess(0.7), [seen(), other])).toMatch(/70% sure/);
    // A refund says nothing about a purchase.
    expect(say(guess(0.7), [seen({ amount: 9_00 })])).toMatch(/70% sure/);
  });

  it('leaves alone what you looked at, lines of a split and what counts nowhere', () => {
    expect(say(entry({ reviewed: true, categoryId: null }))).toBe('done');
    expect(say(entry({ splitParentId: 'x', categoryId: null }))).toBe('done');
    expect(say(entry({ isSplitParent: true, categoryId: null }))).toBe('done');
    expect(say(entry({ excluded: true, categoryId: null }))).toBe('filed');
    expect(say(entry({ kind: 'card_payment', categoryId: null }))).toBe('filed');
  });

  it('waits for a pending one, and for tonight’s sorting', () => {
    expect(say(entry({ pending: true, categoryId: null }))).toBe('waiting');
    const fresh = entry({ categoryId: null, createdAt: '2026-12-19T09:00:00.000Z' });
    expect(say(fresh)).toBe('waiting');
    // Nothing sorts it when the AI is off.
    expect(say(fresh, [], { aiSorts: false })).toBe('It has no category yet.');
    expect(say(entry({ categoryId: null }))).toBe('It has no category yet.');
  });
});

describe('what is odd', () => {
  const before = (n: number, amount: number, over: Partial<Transaction> = {}) =>
    Array.from({ length: n }, (_, i) =>
      entry({ amount, date: `2026-1${i % 2}-0${i + 1}`, reviewed: true, ...over }),
    );

  it('asks about an amount far above the usual at that shop', () => {
    const big = entry({ amount: -95_00 });
    expect(say(big, before(3, -20_00))).toBe('Far above the usual $20.00 here.');
    expect(say(big, before(2, -20_00))).toBe('filed');
    expect(say(big, before(3, -20_00, { name: 'Harbor Books' }))).toBe('filed');
    expect(say(entry({ amount: -58_00 }), before(3, -20_00))).toBe('filed');
    // Three times a coffee is still small money.
    expect(say(entry({ amount: -15_00 }), before(3, -4_00))).toBe('filed');
    // Nothing from months ago is brought up.
    expect(say(entry({ amount: -95_00, date: '2026-10-10' }), before(3, -20_00))).toBe('filed');
  });

  it('knows how far is far in rupees', () => {
    expect(farAboveUsual(-900_00, 'INR', [200_00, 200_00, 200_00])).toBeNull();
    expect(farAboveUsual(-1_500_00, 'INR', [200_00, 200_00, 200_00])).toBe(200_00);
  });

  it('asks about the second of two equal charges, also when the bank says they are separate', () => {
    const first = entry({ date: '2026-12-13', source: 'connector', externalId: 'a' });
    const second = entry({ date: '2026-12-15', source: 'connector', externalId: 'b' });
    expect(say(second, [first])).toBe('Charged twice? $12.00 went here on Dec 13 too.');
    expect(say(first, [second])).toBe('filed');
    expect(say(second, [{ ...first, date: '2026-12-15' }])).toBe(
      'Charged twice? $12.00 went here the same day too.',
    );
    expect(say(second, [{ ...first, date: '2026-12-12' }])).toBe('filed');
    expect(say(second, [{ ...first, amount: -12_50 }])).toBe('filed');
    expect(say(second, [{ ...first, accountId: 'acc_other' }])).toBe('filed');
    expect(say(second, [{ ...first, pending: true }])).toBe('filed');
  });

  it('says so when an odd one has no category either', () => {
    expect(say(entry({ amount: -95_00, categoryId: null }), before(3, -20_00))).toBe(
      'Far above the usual $20.00 here. It has no category yet either.',
    );
  });

  it('stops asking where you let such a pair pass', () => {
    const bus = (date: string, reviewed: boolean) => entry({ amount: -2_75, date, reviewed });
    const now = [bus('2026-12-14', false), bus('2026-12-15', false)] as const;
    expect(say(now[1], [now[0]])).toMatch(/^Charged twice/);
    expect(say(now[1], [now[0], bus('2026-11-02', true), bus('2026-11-03', true)])).toBe('filed');
    expect(say(now[1], [now[0], bus('2026-11-02', true), bus('2026-11-09', true)])).toMatch(
      /^Charged twice/,
    );
  });
});

describe('money that came in', () => {
  const credit = (over: Partial<Transaction> = {}) =>
    entry({ amount: 10_00, name: 'Statement credit', rawName: 'STATEMENT CREDIT', ...over });
  const row = (over: Partial<MoneyBack>): MoneyBack => ({
    id: 'mb1',
    purchaseId: 'buy',
    creditId: 'in',
    kind: 'offer',
    status: 'suggested',
    amount: 10_00,
    currency: 'USD',
    matchScore: 0.5,
    matchedBy: 'matcher',
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
    ...over,
  });
  const buy = entry({ id: 'buy', amount: -60_00, reviewed: true });

  it('asks which purchase it is for, or says that it fits none', () => {
    const t = credit({ id: 'in' });
    const state = reviewer(books([t, buy], { moneyBack: [row({})] })).of(t);
    expect(state).toMatchObject({
      state: 'ask',
      question: {
        reason: 'money_back',
        text: 'Which purchase is this $10.00 for?',
        purchaseIds: ['buy'],
      },
    });
    expect(say(t, [buy])).toBe('Money came in that fits no purchase by itself.');
    expect(say(t, [buy], { moneyBack: [row({ status: 'auto' })] })).toBe('filed');
    expect(say(t, [buy], { moneyBack: [row({ status: 'rejected', purchaseId: null })] })).toBe(
      'filed',
    );
  });

  it('asks so only on a card, and never about a payment to it', () => {
    expect(say(credit({ accountId: 'acc_checking' }))).toBe('filed');
    expect(say(credit({ rawName: 'PAYMENT THANK YOU', name: 'Payment' }))).toBe('filed');
    expect(say(credit({ date: '2026-09-01' }))).toBe('filed');
  });
});

describe('transfers and other people', () => {
  it('files a linked transfer and asks once about a pair that may be one', () => {
    const out = entry({ id: 'o', amount: -500_00, accountId: 'acc_checking', categoryId: null });
    const into = entry({ id: 'i', amount: 500_00, accountId: 'acc_other', categoryId: null });
    const link = (status: TransferLink['status']) => [
      { ...linkOf({ ...out }, { ...into }, 'transfer', status), id: 'l' },
    ];
    const tied = { ...out, transferLinkId: 'l' };
    const tiedIn = { ...into, transferLinkId: 'l' };
    expect(say(tied, [tiedIn], { links: link('auto') })).toBe('filed');
    expect(say(tiedIn, [tied], { links: link('auto') })).toBe('done');
    expect(say(out, [into], { links: link('suggested') })).toBe(
      'This may be money you moved to another account.',
    );
    expect(say(into, [out], { links: link('suggested') })).toBe('waiting');
    expect(say(into, [{ ...out, reviewed: true }], { links: link('suggested') })).toBe(
      'It has no category yet.',
    );
  });

  it('asks about a purchase like one you shared, and about a friend paying back', () => {
    const tom: Tag = { id: `${PERSON_TAG_PREFIX}tom`, name: 'Tom Baker' } as Tag;
    const purchase = entry({
      id: 'w',
      amount: -40_00,
      date: '2026-12-10',
      reviewed: true,
    });
    const { parent: whole, children: lines } = buildSplitChildren(
      purchase,
      shareLines(
        purchase,
        { mine: 1, others: [{ person: tom.id, weight: 1 }] },
        { nameOf: () => tom.name, othersCategoryId: null },
      ),
      (i) => `w${i + 1}`,
      purchase.createdAt,
    );
    const more = { tags: [tom] };
    expect(say(entry({ amount: -18_00 }), [whole, ...lines], more)).toBe(
      'Shared with Tom Baker last time.',
    );
    const paid = entry({
      amount: 20_00,
      accountId: 'acc_checking',
      name: 'Zelle from Tom',
      rawName: 'ZELLE FROM TOM',
      categoryId: null,
    });
    expect(say(paid, [whole, ...lines], more)).toBe('Is this Tom Baker paying you back?');
    // The app divided this one itself, by a standing choice of yours.
    const divided = { ...whole, reviewed: false };
    expect(say(divided, lines, more)).toBe('filed');
    expect(
      say(
        divided,
        lines.map((l) => ({ ...l, categoryId: null })),
        more,
      ),
    ).toBe('It has no category yet.');
  });
});

describe('the setting', () => {
  const sure = entry();
  const unsure = entry({ categoryId: null, amount: -30_00 });
  it('asks about everything new with the reason where there is one, or about nothing', () => {
    expect(say(sure, [], { askAbout: 'everything' })).toBe('new');
    expect(say(unsure, [], { askAbout: 'everything' })).toBe('It has no category yet.');
    expect(say(entry({ pending: true }), [], { askAbout: 'everything' })).toBe('new');
    expect(say(sure, [], { askAbout: 'nothing' })).toBe('filed');
    expect(say(unsure, [], { askAbout: 'nothing' })).toBe('filed');
    expect(say(entry({ reviewed: true }), [], { askAbout: 'everything' })).toBe('done');
  });
});
