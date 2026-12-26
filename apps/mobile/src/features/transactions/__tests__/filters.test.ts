import {
  ACTIVE_TRANSFER_LINK_STATUSES,
  convertAmount,
  summarizeSpending,
  UNCATEGORIZED,
  type FinanceDataset,
  type Transaction,
  type TransactionFilter,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { buildLookups } from '../../../data/selectors';
import { describeTransaction } from '../display';
import {
  countedFor,
  filterChips,
  filterDates,
  filterFromParams,
  filterPath,
  findTransactions,
  isFiltering,
  noFilter,
  sameFilter,
  setParts,
  suggestedName,
  viewFilter,
} from '../filters';
import { applySplit } from '../receiptSplit';

const TODAY = '2026-12-14';
const base = createSampleData();

const find = (patch: Partial<TransactionFilter>, data: FinanceDataset = base, today = TODAY) =>
  findTransactions(data, buildLookups(data), { ...noFilter(), ...patch }, today);
const ids = (list: readonly { id: string }[]) => list.map((t) => t.id);

/** A plain purchase in the sample to play with. */
function purchase(data = base) {
  const t = data.transactions.find(
    (x) =>
      x.amount < -2000 &&
      x.currency === 'USD' &&
      x.kind === 'regular' &&
      !x.pending &&
      !x.isSplitParent &&
      !x.splitParentId &&
      !x.transferLinkId &&
      !x.excluded &&
      x.categoryId,
  );
  if (!t) throw new Error('no purchase in the sample');
  return t;
}

const change = (data: FinanceDataset, id: string, patch: object): FinanceDataset => ({
  ...data,
  transactions: data.transactions.map((t) => (t.id === id ? { ...t, ...patch } : t)),
});

describe('what a filter finds', () => {
  it('says how much of a split it is about, and a selection adds up the same way', () => {
    const t = purchase();
    const some = Math.trunc(t.amount / 4);
    const { data } = applySplit(
      base,
      t.id,
      [
        { amount: some, categoryId: 'cat_travel' },
        { amount: t.amount - some, categoryId: t.categoryId },
      ],
      'test',
      '2026-12-14T12:00:00.000Z',
    );
    const lookups = buildLookups(data);
    const travel = find({ categoryIds: ['cat_travel'] }, data);
    expect(travel.partial.get(t.id)).toEqual({ amount: some, categoryId: 'cat_travel' });
    const row = travel.rows.find((r) => r.id === t.id)!;
    expect(countedFor([row], travel.counted, lookups).map((x) => x.amount)).toEqual([some]);
    expect(describeTransaction(row, lookups, false, travel.partial.get(t.id)).subtitle).toMatch(
      /^Part of \$[\d.,]+ · /,
    );
    // Without a filter the whole of it counts, once.
    const all = find({}, data);
    expect(all.partial.size).toBe(0);
    const whole = countedFor([row], all.counted, lookups);
    expect(whole.reduce((sum, x) => sum + x.amount, 0)).toBe(t.amount);
  });

  it('counts both sides of a linked transfer that is selected, so it comes to nothing', () => {
    const lookups = buildLookups(base);
    const link = base.transferLinks.find(
      (l) => ACTIVE_TRANSFER_LINK_STATUSES.includes(l.status) && l.outCurrency === l.inCurrency,
    )!;
    const out = base.transactions.find((x) => x.id === link.outTransactionId)!;
    const sum = countedFor([out], find({}).counted, lookups).reduce((n, x) => n + x.amount, 0);
    expect(sum).toBe(link.inAmount - link.outAmount);
  });

  it('an empty filter keeps the list as it is', () => {
    const { rows, counted } = find({});
    expect(rows).toBe(base.transactions);
    expect(counted).toBe(base.transactions);
    expect(isFiltering(noFilter())).toBe(false);
  });

  it('keeps one account, one category and one way of the money together', () => {
    const t = purchase();
    const { rows } = find({
      accountIds: [t.accountId],
      categoryIds: [t.categoryId!],
      direction: 'out',
    });
    expect(ids(rows)).toContain(t.id);
    for (const r of rows) {
      expect(r.accountId).toBe(t.accountId);
      expect(r.categoryId).toBe(t.categoryId);
      expect(r.amount).toBeLessThan(0);
    }
  });

  it('finds transactions without a category, but not linked transfers', () => {
    const t = purchase();
    const data = change(base, t.id, { categoryId: null });
    const { rows } = find({ categoryIds: [UNCATEGORIZED] }, data);
    expect(ids(rows)).toContain(t.id);
    const lookups = buildLookups(data);
    for (const r of rows) {
      const link = r.transferLinkId ? lookups.linksById.get(r.transferLinkId) : undefined;
      expect(link === undefined || !['auto', 'confirmed'].includes(link.status)).toBe(true);
    }
  });

  it('includes the first and the last day', () => {
    const t = purchase();
    expect(ids(find({ from: t.date, to: t.date }).rows)).toContain(t.id);
    const { rows } = find({ from: '2026-11-01', to: '2026-11-30' });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.date.startsWith('2026-11'))).toBe(true);
  });

  it('looks for every word in name, bank text, category, tags, notes and account', () => {
    const t = purchase();
    const tag = base.tags[0]!;
    const data = change(base, t.id, {
      name: 'Corner Bakery',
      rawName: 'SQ *CRNR BKRY 0042',
      notes: 'Birthday cake for Asha',
      tagIds: [tag.id],
    });
    for (const text of ['bakery', 'BKRY', 'cake asha', 'birthday corner', tag.name])
      expect(ids(find({ text }, data).rows)).toContain(t.id);
    expect(find({ text: 'bakery nowhere' }, data).rows).toEqual([]);
  });

  it('finds an amount as it is typed', () => {
    const t = purchase();
    const data = change(base, t.id, { amount: -123_456, originalAmount: -123_456 });
    for (const text of ['1234', '1,234.5', '$1234.56', '1234.56'])
      expect(ids(find({ text }, data).rows)).toContain(t.id);
    for (const text of ['123', '234.56', '1234.57'])
      expect(ids(find({ text }, data).rows)).not.toContain(t.id);
  });

  it('compares amounts in one currency, whatever the account is in', () => {
    const rupees = base.transactions.find((t) => t.currency === 'INR' && t.amount < 0)!;
    const rate = 90;
    const data: FinanceDataset = {
      ...change(base, rupees.id, { amount: -rate * 100_00 }),
      fxRates: [
        {
          base: 'USD',
          quote: 'INR',
          rate,
          date: '2020-01-01',
          asOf: '2020-01-01T00:00:00Z',
          source: 'manual',
        } as FinanceDataset['fxRates'][number],
      ],
    };
    expect(ids(find({ min: 100_00, max: 100_00 }, data).rows)).toContain(rupees.id);
    expect(ids(find({ min: 100_01 }, data).rows)).not.toContain(rupees.id);
    // Without a rate its size is not known, so it is not claimed to match.
    expect(ids(find({ min: 1 }, { ...data, fxRates: [] }).rows)).not.toContain(rupees.id);
  });

  it('keeps pending, left-out, changed and receipt-carrying transactions apart', () => {
    const t = purchase();
    const data = change(base, t.id, {
      excluded: true,
      receiptId: 'rcp_x',
      userEditedFields: ['name'],
      reviewed: false,
    });
    expect(ids(find({ flags: ['excluded', 'receipt', 'edited', 'filed'] }, data).rows)).toEqual([
      t.id,
    ]);
    // Left out of reports, it is nothing to look at.
    expect(ids(find({ flags: ['excluded', 'unreviewed'] }, data).rows)).toEqual([]);
    const pending = find({ flags: ['pending'] }, data).rows;
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.every((p) => p.pending)).toBe(true);
  });

  it('finds what reports count as spending or income, adding up to the same total', () => {
    const month = { from: '2026-10-01', to: '2026-10-31' };
    const { treatment } = buildLookups(base);
    const total = summarizeSpending(base.transactions, treatment, {
      ...month,
      currency: 'USD',
      rates: base.fxRates,
    });
    const sum = (list: readonly Transaction[]) =>
      list.reduce(
        (s, t) =>
          s +
          (convertAmount(t.amount, t.currency, 'USD', base.fxRates, {
            mode: 'on',
            date: t.date,
          }) ?? 0),
        0,
      );
    expect(total.spending).toBeGreaterThan(0);
    expect(sum(find({ ...month, flags: ['spending'] }).counted)).toBe(-total.spending);
    expect(sum(find({ ...month, flags: ['income'] }).counted)).toBe(total.income);
    const either = find({ ...month, flags: ['income', 'spending'] });
    expect(sum(either.counted)).toBe(total.income - total.spending);
    expect(either.rows.some((t) => t.transferLinkId !== null)).toBe(false);
  });

  it('finds a split through its parts and adds up only the parts that match', () => {
    const t = purchase();
    const other = base.categories.find((c) => c.kind === 'expense' && c.id !== t.categoryId)!;
    const third = base.categories.find(
      (c) => c.kind === 'expense' && c.id !== t.categoryId && c.id !== other.id,
    )!;
    const { data, error } = applySplit(
      base,
      t.id,
      [
        { amount: t.amount + 500, categoryId: other.id, notes: 'Lunch' },
        { amount: -500, categoryId: third.id },
      ],
      'k',
      '2026-12-14T00:00:00Z',
    );
    expect(error).toBeNull();
    const only = { from: t.date, to: t.date, names: [t.name] };
    const found = find({ ...only, categoryIds: [third.id] }, data);
    expect(ids(found.rows)).toEqual([t.id]);
    expect(found.counted.map((c) => c.amount)).toEqual([-500]);
    // The category the whole had before it was split no longer counts.
    expect(find({ ...only, categoryIds: [t.categoryId!] }, data).rows).toEqual([]);
    // A note on one part finds the split, and so does the size of the whole.
    expect(ids(find({ ...only, text: 'lunch' }, data).rows)).toEqual([t.id]);
    expect(find({ ...only, min: -t.amount }, data).counted).toHaveLength(2);
  });

  it('shows a linked transfer once when only its receiving side matches', () => {
    const lookups = buildLookups(base);
    const link = base.transferLinks.find((l) => {
      const a = lookups.transactionsById.get(l.outTransactionId);
      const b = lookups.transactionsById.get(l.inTransactionId);
      return ['auto', 'confirmed'].includes(l.status) && a && b && a.accountId !== b.accountId;
    })!;
    const into = lookups.transactionsById.get(link.inTransactionId)!;
    const { rows } = find({ accountIds: [into.accountId], from: into.date, to: into.date });
    expect(ids(rows)).toContain(link.outTransactionId);
    expect(ids(rows)).not.toContain(link.inTransactionId);
  });
});

describe('periods', () => {
  it.each([
    ['this_month', '2026-12-01', '2026-12-31'],
    ['last_month', '2026-11-01', '2026-11-30'],
    ['last_30_days', '2026-11-15', '2026-12-14'],
    ['last_90_days', '2026-09-16', '2026-12-14'],
    ['this_year', '2026-01-01', '2026-12-31'],
    ['last_year', '2025-01-01', '2025-12-31'],
  ] as const)('%s runs from %s to %s', (period, from, to) => {
    expect(filterDates({ period, from: null, to: null }, TODAY)).toEqual({ from, to });
  });

  it('last month in January is December of the year before', () => {
    expect(filterDates({ period: 'last_month', from: null, to: null }, '2027-01-05')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });
});

describe('chips', () => {
  const lookups = buildLookups(base);
  const chips = (patch: Partial<TransactionFilter>) =>
    filterChips({ ...noFilter(), ...patch }, lookups, base.tags, TODAY);

  it('say what is set, and each takes its own part out', () => {
    const category = base.categories[0]!;
    const list = chips({
      from: '2026-12-01',
      to: '2026-12-10',
      direction: 'out',
      categoryIds: [category.id, UNCATEGORIZED],
      min: 1000,
      max: 2550,
      flags: ['pending'],
    });
    expect(list.map((c) => c.label)).toEqual([
      'Dec 1 to Dec 10',
      'Money out',
      category.name,
      'No category',
      '$10 to $25.50',
      'Pending',
    ]);
    expect(list[2]!.without.categoryIds).toEqual([UNCATEGORIZED]);
    expect(list[4]!.without).toMatchObject({ min: null, max: null, direction: 'out' });
  });

  it('count long lists and name what is gone', () => {
    const three = base.accounts.slice(0, 3).map((a) => a.id);
    expect(chips({ accountIds: three }).map((c) => c.label)).toEqual(['3 accounts']);
    expect(chips({ tagIds: ['tag_gone'] }).map((c) => c.label)).toEqual(['No longer there']);
    expect(chips({ from: '2025-12-31' }).map((c) => c.label)).toEqual(['From Dec 31, 2025']);
  });

  it('suggest a name for a view', () => {
    expect(suggestedName(chips({ period: 'this_month', direction: 'out', min: 5 }), 'coffee')).toBe(
      'coffee, This month, Money out',
    );
  });
});

describe('saved views', () => {
  it('store only what is set, and read the same', () => {
    const f = { ...noFilter('INR'), categoryIds: ['a'], period: 'this_month' as const };
    expect(setParts(f)).toEqual({ categoryIds: ['a'], period: 'this_month' });
    expect(setParts({ ...f, min: 100 })).toMatchObject({ min: 100, currency: 'INR' });
    expect(sameFilter(viewFilter({ id: 'v', name: 'x', filter: setParts(f) }, 'USD'), f)).toBe(
      true,
    );
  });

  it('are the same whatever the order of their lists', () => {
    expect(sameFilter({ tagIds: ['a', 'b'] }, { tagIds: ['b', 'a'] })).toBe(true);
    expect(sameFilter({ tagIds: ['a'] }, { tagIds: ['a', 'b'] })).toBe(false);
  });
});

describe('the address of a list', () => {
  const read = (path: string) =>
    filterFromParams(Object.fromEntries(new URL(path, 'https://app.test').searchParams), 'USD');

  it('comes back as the same filter', () => {
    const f: TransactionFilter = {
      ...noFilter('INR'),
      text: 'chai & samosa',
      from: '2026-01-01',
      to: '2026-12-31',
      categoryIds: ['cat_food', UNCATEGORIZED],
      names: ["Joe's, Inc.", 'A&B 100%'],
      kinds: ['transfer'],
      flags: ['receipt'],
      direction: 'in',
      min: 0,
      max: 5000,
    };
    expect(read(filterPath(f, 'Food'))).toEqual(f);
    expect(read(filterPath({ period: 'last_year' }, 'x'))).toEqual({
      ...noFilter(),
      period: 'last_year',
    });
  });

  it('ignores what it cannot read', () => {
    expect(
      filterFromParams(
        { from: 'yesterday', period: 'ages', money: 'up', min: '-5', only: 'pending,odd', q: '' },
        'USD',
      ),
    ).toEqual({ ...noFilter(), flags: ['pending'] });
  });
});
