import {
  addDays,
  addMonthsToMonth,
  convertAmount,
  firstDayOfMonth,
  formatMoney,
  formatShortDate,
  isPersonTag,
  isSomeonesShare,
  lastDayOfMonth,
  monthOf,
  moneyBackLine,
  moneyBackPlace,
  personOn,
  reportTreatment,
  UNCATEGORIZED,
  withMoneyBack,
  type CurrencyCode,
  type FilterFlag,
  type FilterPeriod,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type SavedView,
  type Transaction,
  type TransactionFilter,
} from '@manaclaude/shared';
import { memoOn } from '../../data/memo';
import type { Lookups } from '../../data/selectors';
import { activeLink, moneyBackPurchase, type MatchedPart } from './display';
import { amountText, kindLabel } from './edit';

/**
 * Filtering the Transactions list. Everything here is pure: the filter itself
 * (shared `TransactionFilter`, so saved views can sync), which rows it finds,
 * what they add up to, and how it reads as chips and as an address.
 */

export function noFilter(currency: CurrencyCode = 'USD'): TransactionFilter {
  return {
    text: '',
    period: null,
    from: null,
    to: null,
    accountIds: [],
    categoryIds: [],
    tagIds: [],
    names: [],
    kinds: [],
    direction: null,
    min: null,
    max: null,
    currency,
    flags: [],
  };
}

/** Only the parts that are set, as a saved view stores them. */
export function setParts(f: TransactionFilter): Partial<TransactionFilter> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(f)) {
    if (key === 'currency') continue;
    if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
    out[key] = value;
  }
  // The currency only says what the two amounts are in.
  if (f.min !== null || f.max !== null) out.currency = f.currency;
  return out as Partial<TransactionFilter>;
}

export function isFiltering(f: TransactionFilter): boolean {
  return Object.keys(setParts(f)).length > 0;
}

export function sameFilter(a: Partial<TransactionFilter>, b: Partial<TransactionFilter>): boolean {
  const key = (f: Partial<TransactionFilter>) => {
    const parts = setParts({ ...noFilter(), ...f });
    return JSON.stringify(
      Object.entries(parts)
        .map(([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v] as const)
        .sort(([x], [y]) => (x < y ? -1 : 1)),
    );
  };
  return key(a) === key(b);
}

export const viewFilter = (view: SavedView, currency: CurrencyCode): TransactionFilter => ({
  ...noFilter(currency),
  ...view.filter,
});

export const PERIOD_LABEL: Record<FilterPeriod, string> = {
  this_month: 'This month',
  last_month: 'Last month',
  last_30_days: 'Last 30 days',
  last_90_days: 'Last 90 days',
  this_year: 'This year',
  last_year: 'Last year',
};

export const FLAG_LABEL: Record<FilterFlag, string> = {
  pending: 'Pending',
  unreviewed: 'To review',
  filed: 'Filed by the app',
  receipt: 'With a receipt',
  excluded: 'Left out of reports',
  edited: 'Changed by hand',
  spending: 'Counts as spending',
  income: 'Counts as income',
};

/** The first and last day a filter covers; null where it is open. */
export function filterDates(
  f: Pick<TransactionFilter, 'period' | 'from' | 'to'>,
  today: LocalDate,
): { from: LocalDate | null; to: LocalDate | null } {
  const month = monthOf(today);
  const year = today.slice(0, 4);
  switch (f.period) {
    case 'this_month':
      return { from: firstDayOfMonth(month), to: lastDayOfMonth(month) };
    case 'last_month': {
      const last = addMonthsToMonth(month, -1);
      return { from: firstDayOfMonth(last), to: lastDayOfMonth(last) };
    }
    case 'last_30_days':
      return { from: addDays(today, -29), to: today };
    case 'last_90_days':
      return { from: addDays(today, -89), to: today };
    case 'this_year':
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    case 'last_year': {
      const last = String(Number(year) - 1);
      return { from: `${last}-01-01`, to: `${last}-12-31` };
    }
    case null:
      return { from: f.from, to: f.to };
  }
}

type Data = Pick<FinanceDataset, 'transactions' | 'tags' | 'fxRates'>;

/** Everything about a transaction that the search looks in, in small letters. */
function searchText(t: Transaction, tags: ReadonlyMap<string, string>, lookups: Lookups): string {
  const category = t.categoryId ? lookups.categoriesById.get(t.categoryId)?.name : 'Uncategorized';
  return [
    t.name,
    t.rawName,
    category,
    lookups.accountsById.get(t.accountId)?.name,
    t.notes,
    ...t.tagIds.map((id) => tags.get(id)),
    // A credit that names no shop is found by the shop it is for.
    moneyBackPurchase(t, lookups)?.name,
    // A search for a friend finds what you shared with them.
    ...(lookups.shared.purchases.get(t.id)?.others.map((o) => tags.get(o.person)) ?? []),
  ]
    .filter(Boolean)
    .join(' \n ')
    .toLowerCase();
}

/** "12" finds 12.00 to 12.99, "12.5" finds 12.50 to 12.59. */
function amountMatches(t: Transaction, word: string): boolean {
  const typed = word.replace(/^[^\d.]+/, '').replace(/,/g, '');
  if (!/^\d+(\.\d*)?$/.test(typed)) return false;
  return [amountText(t.amount, t.currency), amountText(t.originalAmount, t.originalCurrency)].some(
    (text) =>
      text === typed ||
      (text.startsWith(typed) && (typed.includes('.') || text[typed.length] === '.')),
  );
}

export interface Found {
  /** What the list shows: a split as its whole, a linked transfer as its "out" side. */
  rows: Transaction[];
  /**
   * What the totals are made of: only the parts of a split that match, and of
   * a shared purchase your own part unless the filter asks for a person.
   */
  counted: Transaction[];
  /** The splits in `rows` of which only some parts match, with how much that is. */
  partial: ReadonlyMap<Id, MatchedPart>;
}

const WHOLE: ReadonlyMap<Id, MatchedPart> = new Map();

/** Without what other people owe you of a purchase you had a part in. */
function withoutTheirs(data: Data, lookups: Lookups): Transaction[] {
  const { purchases } = lookups.shared;
  if (purchases.size === 0) return data.transactions;
  return memoOn(data.transactions, 'withoutTheirs', purchases, () =>
    data.transactions.filter(
      (t) => !isSomeonesShare(t) || !purchases.get(t.splitParentId!)?.mine.length,
    ),
  );
}

/**
 * The transactions a filter finds. A split is found through its parts: it is
 * listed when any part matches, and only those parts are added up. A linked
 * transfer is listed when either side matches.
 */
export function findTransactions(
  data: Data,
  lookups: Lookups,
  f: TransactionFilter,
  today: LocalDate,
): Found {
  if (!isFiltering(f))
    return { rows: data.transactions, counted: withoutTheirs(data, lookups), partial: WHOLE };
  const { from, to } = filterDates(f, today);
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  const accounts = new Set(f.accountIds);
  const categories = new Set(f.categoryIds);
  const tags = new Set(f.tagIds);
  const asksPerson = f.tagIds.some(isPersonTag);
  const names = new Set(f.names);
  const kinds = new Set(f.kinds);
  const flags = new Set(f.flags);
  const sides = new Set<string>(f.flags.filter((x) => x === 'spending' || x === 'income'));
  const tagNames = memoOn(
    data.tags,
    'names',
    null,
    () => new Map(data.tags.map((t) => [t.id, t.name])),
  );
  // Reading every name again for each letter typed would be slow on a long history.
  const texts = memoOn(data, 'searchTexts', lookups, () => new Map<string, string>());
  const textOf = (t: Transaction) => {
    const had = texts.get(t.id);
    if (had !== undefined) return had;
    const made = searchText(t, tagNames, lookups);
    texts.set(t.id, made);
    return made;
  };
  const inRange = (t: Transaction) => {
    if (f.min === null && f.max === null) return true;
    const converted = convertAmount(t.amount, t.currency, f.currency, data.fxRates, {
      mode: 'on',
      date: t.date,
    });
    if (converted === null) return false;
    const size = Math.abs(converted);
    return (f.min === null || size >= f.min) && (f.max === null || size <= f.max);
  };
  /** `whole` is the split a part belongs to: it carries the receipt, and its text and size count too. */
  const matches = (t: Transaction, whole?: Transaction): boolean => {
    if (from !== null && t.date < from) return false;
    if (to !== null && t.date > to) return false;
    if (accounts.size > 0 && !accounts.has(t.accountId)) return false;
    if (categories.size > 0) {
      // Someone's part of the groceries is found under groceries.
      const id =
        whole && isSomeonesShare(t)
          ? whole.categoryId
          : (moneyBackLine(t, lookups.treatment) ?? t).categoryId;
      // A linked transfer or a friend's payment shows no category, so it is not "without one" either.
      if (
        id === null &&
        (activeLink(t, lookups) || personOn(t) || moneyBackPlace(t, lookups.treatment))
      )
        return false;
      if (!categories.has(id ?? UNCATEGORIZED)) return false;
    }
    if (tags.size > 0 && !t.tagIds.some((id) => tags.has(id))) return false;
    if (names.size > 0 && !names.has(t.name) && !(whole && names.has(whole.name))) return false;
    if (kinds.size > 0 && !kinds.has(t.kind)) return false;
    if (f.direction === 'out' ? t.amount >= 0 : f.direction === 'in' && t.amount <= 0) return false;
    if (flags.has('pending') && !t.pending) return false;
    if (flags.has('unreviewed') && lookups.review.of(whole ?? t).state !== 'ask') return false;
    if (flags.has('filed') && lookups.review.of(whole ?? t).state !== 'filed') return false;
    if (flags.has('receipt') && (whole ?? t).receiptId === null) return false;
    if (flags.has('excluded') && !t.excluded) return false;
    if (flags.has('edited') && t.userEditedFields.length === 0) return false;
    if (sides.size > 0 && !sides.has(reportTreatment(t, lookups.treatment).kind)) return false;
    if (!inRange(t) && !(whole && inRange(whole))) return false;
    return words.every(
      (w) =>
        textOf(t).includes(w) ||
        amountMatches(t, w) ||
        (whole !== undefined && (textOf(whole).includes(w) || amountMatches(whole, w))),
    );
  };

  const parts = memoOn(data.transactions, 'splitParts', null, () => {
    const byParent = new Map<string, Transaction[]>();
    for (const t of data.transactions) {
      if (!t.splitParentId) continue;
      const list = byParent.get(t.splitParentId);
      if (list) list.push(t);
      else byParent.set(t.splitParentId, [t]);
    }
    return byParent;
  });

  const listed = new Set<string>();
  let counted: Transaction[] = [];
  const partial = new Map<Id, MatchedPart>();
  for (const t of data.transactions) {
    if (t.splitParentId) continue;
    const mine = lookups.shared.purchases.get(t.id)?.mine;
    const pieces =
      mine && mine.length > 0 && !asksPerson ? mine : t.isSplitParent ? parts.get(t.id) : undefined;
    if (pieces && pieces.length > 0) {
      const found = pieces.filter((p) => matches(p, t));
      if (found.length === 0) continue;
      listed.add(t.id);
      // Bought for others alone: one row, whichever of them the search found.
      if (mine?.length === 0 && !asksPerson) {
        counted.push(...pieces);
        continue;
      }
      counted.push(...found);
      if (found.length < pieces.length)
        partial.set(t.id, {
          amount: found.reduce((sum, p) => sum + p.amount, 0),
          categoryId: found.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a))
            .categoryId,
          ...(found.every(isSomeonesShare) ? { people: found.map((p) => personOn(p)!) } : {}),
        });
      continue;
    }
    if (!matches(t)) continue;
    counted.push(t);
    const link = activeLink(t, lookups);
    // The list shows a linked pair once, as the side where money left.
    if (
      link &&
      link.inTransactionId === t.id &&
      lookups.transactionsById.has(link.outTransactionId)
    )
      listed.add(link.outTransactionId);
    else listed.add(t.id);
  }
  const { credits } = lookups.moneyBack;
  if (sides.size > 0 && credits.length > 0) {
    // What counts, counts under its purchase: with it, and in no other list.
    counted = withMoneyBack(counted, credits, lookups.treatment);
    const kept = new Set(counted.map((t) => t.splitParentId ?? t.id));
    for (const t of credits) if (!t.splitParentId && !kept.has(t.id)) listed.delete(t.id);
  }
  return { rows: data.transactions.filter((t) => listed.has(t.id)), counted, partial };
}

/**
 * What some of the rows stand for in a total or a file: a split's parts in
 * place of its whole, and both sides of a linked transfer, which even out.
 */
export function countedFor(
  rows: readonly Transaction[],
  counted: readonly Transaction[],
  lookups: Lookups,
): Transaction[] {
  const ids = new Set(rows.map((t) => t.id));
  const links = new Set(rows.map((t) => activeLink(t, lookups)?.id).filter((id) => id));
  const split = new Set(counted.map((t) => t.splitParentId));
  return counted.filter((t) => {
    if (split.has(t.id)) return false;
    if (ids.has(t.id) || (t.splitParentId !== null && ids.has(t.splitParentId))) return true;
    return links.size > 0 && links.has(activeLink(t, lookups)?.id);
  });
}

export interface FilterChip {
  key: string;
  label: string;
  /** The filter with this part taken out. */
  without: TransactionFilter;
}

/** Names a chip can show; anything longer becomes a count. */
const NAMED_CHIPS = 2;

/** What a filter is made of, one chip per part. The words typed in the search box have no chip. */
export function filterChips(
  f: TransactionFilter,
  lookups: Pick<Lookups, 'accountsById' | 'categoriesById'>,
  tags: FinanceDataset['tags'],
  today: LocalDate,
): FilterChip[] {
  const chips: FilterChip[] = [];
  const add = (key: string, label: string, patch: Partial<TransactionFilter>) =>
    chips.push({ key, label, without: { ...f, ...patch } });

  if (f.period) add('period', PERIOD_LABEL[f.period], { period: null });
  else if (f.from && f.to)
    add(
      'dates',
      f.from === f.to
        ? formatShortDate(f.from, today)
        : `${formatShortDate(f.from, today)} to ${formatShortDate(f.to, today)}`,
      { from: null, to: null },
    );
  else if (f.from) add('dates', `From ${formatShortDate(f.from, today)}`, { from: null });
  else if (f.to) add('dates', `Until ${formatShortDate(f.to, today)}`, { to: null });

  if (f.direction)
    add('direction', f.direction === 'out' ? 'Money out' : 'Money in', { direction: null });

  const list = (
    field: 'accountIds' | 'categoryIds' | 'tagIds' | 'names',
    nameOf: (id: string) => string | undefined,
    many: string,
  ) => {
    const values = f[field];
    if (values.length > NAMED_CHIPS) add(field, `${values.length} ${many}`, { [field]: [] });
    else
      for (const id of values)
        add(`${field}-${id}`, nameOf(id) ?? 'No longer there', {
          [field]: values.filter((v) => v !== id),
        });
  };
  list('names', (n) => n, 'names');
  list('accountIds', (id) => lookups.accountsById.get(id)?.name, 'accounts');
  list(
    'categoryIds',
    (id) => (id === UNCATEGORIZED ? 'No category' : lookups.categoriesById.get(id)?.name),
    'categories',
  );
  list('tagIds', (id) => tags.find((t) => t.id === id)?.name, 'tags');

  if (f.min !== null || f.max !== null) {
    const show = (n: number) =>
      formatMoney(n, f.currency, { cents: n % 100 === 0 ? 'never' : 'always' });
    add(
      'amount',
      f.min !== null && f.max !== null
        ? `${show(f.min)} to ${show(f.max)}`
        : f.min !== null
          ? `${show(f.min)} or more`
          : `Up to ${show(f.max!)}`,
      { min: null, max: null },
    );
  }
  for (const kind of f.kinds)
    add(`kind-${kind}`, kindLabel(kind), { kinds: f.kinds.filter((k) => k !== kind) });
  for (const flag of f.flags)
    add(`flag-${flag}`, FLAG_LABEL[flag], { flags: f.flags.filter((x) => x !== flag) });
  return chips;
}

/** What to call a new view: its first parts, such as "Money out, Dining out". */
export function suggestedName(chips: readonly FilterChip[], text: string): string {
  const parts = chips.slice(0, 2).map((c) => c.label);
  if (text.trim()) parts.unshift(text.trim());
  return parts.join(', ').slice(0, 60);
}

const LISTS = ['accountIds', 'categoryIds', 'tagIds', 'names', 'kinds', 'flags'] as const;
const SHORT: Record<(typeof LISTS)[number], string> = {
  accountIds: 'accounts',
  categoryIds: 'categories',
  tagIds: 'tags',
  names: 'names',
  kinds: 'kinds',
  flags: 'only',
};

/** The address of the list a filter shows, for a chart or a total to open. */
export function filterPath(filter: Partial<TransactionFilter>, title: string): string {
  const f = setParts({ ...noFilter(), ...filter });
  const query = new URLSearchParams({ title });
  if (f.text) query.set('q', f.text);
  if (f.period) query.set('period', f.period);
  if (f.from) query.set('from', f.from);
  if (f.to) query.set('to', f.to);
  if (f.direction) query.set('money', f.direction);
  for (const key of LISTS)
    // A name may hold a comma, so each value has its own encoding inside the list.
    if (f[key]) query.set(SHORT[key], f[key].map((v) => encodeURIComponent(v)).join(','));
  if (f.min !== undefined && f.min !== null) query.set('min', String(f.min));
  if (f.max !== undefined && f.max !== null) query.set('max', String(f.max));
  if (f.currency) query.set('currency', f.currency);
  return `/transactions/list?${query.toString()}`;
}

type Params = Record<string, string | string[] | undefined>;

/** The filter in an address made by `filterPath`. Anything it can't read is left out. */
/** The entries that nobody had to look at, on a page of their own. */
export const FILED_PATH = filterPath({ flags: ['filed'] }, 'Filed by the app');

export function filterFromParams(params: Params, currency: CurrencyCode): TransactionFilter {
  const one = (key: string): string | null => {
    const v = params[key];
    const text = Array.isArray(v) ? v[0] : v;
    return text ? text : null;
  };
  const many = (key: string): string[] =>
    (one(key) ?? '')
      .split(',')
      .filter(Boolean)
      .map((v) => {
        try {
          return decodeURIComponent(v);
        } catch {
          return v;
        }
      });
  const date = (key: string) => {
    const v = one(key);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };
  const whole = (key: string) => {
    const v = one(key);
    return v && /^\d{1,15}$/.test(v) ? Number(v) : null;
  };
  const period = one('period');
  const money = one('money');
  const given = one('currency');
  return {
    ...noFilter(given && /^[A-Z]{3}$/.test(given) ? given : currency),
    text: one('q') ?? '',
    period: period && period in PERIOD_LABEL ? (period as FilterPeriod) : null,
    from: date('from'),
    to: date('to'),
    accountIds: many('accounts'),
    categoryIds: many('categories'),
    tagIds: many('tags'),
    names: many('names'),
    kinds: many('kinds') as TransactionFilter['kinds'],
    flags: many('only').filter((v): v is FilterFlag => v in FLAG_LABEL),
    direction: money === 'out' || money === 'in' ? money : null,
    min: whole('min'),
    max: whole('max'),
  };
}
