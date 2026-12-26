import {
  addDays,
  addMonthsToMonth,
  asMine,
  billParts,
  classifyAccountType,
  computeBudgetMonth,
  convertAmount,
  debtDue,
  debtFacts,
  DEBT_PAYMENT_DAYS,
  firstDayOfMonth,
  formatMoney,
  formatMonth,
  formatShortDate,
  giftCardsWorth,
  goalProgress,
  isDebtPayment,
  isPersonTag,
  isSomeonesShare,
  lastDayOfMonth,
  moneyBackByLine,
  moneyBackLine,
  moneyBackPlace,
  monthOf,
  NO_SHARING,
  parseDateWithFormat,
  passBalance,
  peopleIn,
  PERSON_TAG_PREFIX,
  personOn,
  plainTags,
  reportTreatment,
  resultsFromActivities,
  sharedCosts,
  summarizePosition,
  summarizeSpending,
  UNCATEGORIZED,
  withMoneyBack,
  type AskLookup,
  type Category,
  type CategoryBudget,
  type CategoryGroup,
  type CurrencyCode,
  type FxRate,
  type Id,
  type LocalDate,
  type MinorUnits,
  type MoneyBack,
  type RecurringItem,
  type Settings,
  type SpendingSummary,
  type Tag,
  type Transaction,
  type TransactionFilter,
  type TransferLink,
  type TreatmentContext,
  type TreatmentReason,
  type YearMonth,
} from '@manaclaude/shared';
import { z } from 'zod';
import { selectAll } from '../db/table';
import {
  balanceSnapshotsTable,
  activitiesTable,
  budgetsTable,
  categoriesTable,
  categoryGroupsTable,
  goalsTable,
  holdingsTable,
  ordersTable,
  passesTable,
  receiptsTable,
  recurringTable,
  securitiesTable,
  tagsTable,
  taxLotsTable,
  transactionsTable,
  transferLinksTable,
} from '../db/tables';
import { loadRates } from '../fx/service';
import { countedGiftCards, giftCardsTotal } from '../services/gift-cards';
import { listAccounts } from '../services/accounts';
import { loadCounting } from '../services/counting';
import { recurringForecast } from '../services/recurring-forecast';
import { toReview } from '../services/review';
import { currentPlan } from '../services/spending-plan';
import type { JsonSchema } from './types';

/**
 * What the AI can look up to answer a question. Look-ups only read. They add
 * up with the same shared code as the app's pages, so an answer agrees with
 * them and the AI never does sums. They answer in plain lines, which cost a
 * model about a quarter of what JSON does.
 */

/** Each look-up, as it is explained to the AI. */
export const LOOKUPS = {
  transactions:
    'single purchases, payments and income, with how many there are and what they add up to. Takes text (words in the name, notes, category, account or tags), from, to, account, category, tag, only ("spending" or "income"), order ("newest", "oldest" or "largest").',
  review:
    'new transactions the app has a question about, and why each one is asked: no category or a doubtful one, a possible second charge, an unusual amount, money that fits no purchase.',
  spending:
    'what was spent from "from" to "to", grouped by "by": "category", "shop", "account", "month" or "tag". By month it has income too. Also takes text, account, category and tag.',
  budgets: 'each budget for the month of "from": planned, spent and left.',
  bills:
    'bills, subscriptions and regular income: amount, how often, next date and price changes, and what is due in the next 30 days.',
  plan: 'what is left to spend this month after bills and savings.',
  net_worth: 'net worth now by kind of account, and at the end of each month from "from" to "to".',
  debts:
    'credit cards and loans: what is owed, the interest, when the next payment is due, the least it takes and whether it is paid.',
  investments:
    'what is held: value, cost and gain. With text (a symbol or a name) also when each part was bought.',
  trades:
    'buys, sells, dividends, interest and fees from "from" to "to", with the gains from sales. Text (a symbol or a name) narrows it.',
  receipts:
    'the single items on receipts and in online orders. Takes text (a shop or an item), from, to.',
  shared:
    "who owes what for costs shared with other people. With a person's name in text, every purchase and payment with them.",
  goals: 'savings goals: how far each is, and what it needs each month.',
  cards: 'gift cards, memberships and tickets: what is left on them and when they run out.',
} as const;

export type LookupKind = keyof typeof LOOKUPS;
const KINDS = Object.keys(LOOKUPS) as [LookupKind, ...LookupKind[]];

const ONLY = ['spending', 'income'] as const;
const BY = ['category', 'shop', 'account', 'month', 'tag'] as const;
const ORDER = ['newest', 'oldest', 'largest'] as const;

const orNull = { type: ['string', 'null'] };
const FIELDS = {
  text: orNull,
  from: orNull,
  to: orNull,
  account: orNull,
  category: orNull,
  tag: orNull,
  only: orNull,
  by: orNull,
  order: orNull,
};

/** One look-up as the AI asks for it. */
export const LOOKUP_REPLY: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { kind: { type: 'string', enum: KINDS }, ...FIELDS },
  required: ['kind', ...Object.keys(FIELDS)],
};

const words = z
  .string()
  .nullish()
  .catch(null)
  .transform((v) => v?.trim().slice(0, 100) || null);

/** A day, or the first or last one of a month written as "2026-10". */
const day = (edge: 'first' | 'last') =>
  words.transform((v): LocalDate | null => {
    if (!v) return null;
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v))
      return edge === 'first' ? firstDayOfMonth(v) : lastDayOfMonth(v);
    return parseDateWithFormat(v.slice(0, 10), 'YYYY-MM-DD');
  });

const oneOf = <T extends string>(options: readonly [T, ...T[]]) =>
  z
    .enum(options)
    .nullish()
    .catch(null)
    .transform((v) => v ?? null);

export const lookupSchema = z.object({
  kind: z.enum(KINDS),
  text: words,
  from: day('first'),
  to: day('last'),
  account: words,
  category: words,
  tag: words,
  only: oneOf(ONLY),
  by: oneOf(BY),
  order: oneOf(ORDER),
});
export type Lookup = z.infer<typeof lookupSchema>;

/** What most look-ups need, read once. */
export interface Books {
  db: D1Database;
  settings: Settings;
  today: LocalDate;
  /** Totals are in this one. */
  currency: CurrencyCode;
  accounts: Awaited<ReturnType<typeof listAccounts>>;
  groups: CategoryGroup[];
  categories: Category[];
  tags: Tag[];
  rates: FxRate[];
  treatment: TreatmentContext;
  /** Entries that came back for a purchase: a total takes those of its purchases along. */
  credits: Transaction[];
  /** The purchases they came back for, by id. */
  purchases: ReadonlyMap<Id, Transaction>;
  /** What came back for each purchase or line of one, by its id. */
  cameBack: ReadonlyMap<Id, MinorUnits>;
  /** Linked and expected. */
  moneyBack: MoneyBack[];
  links: TransferLink[];
}

export async function openBooks(
  db: D1Database,
  settings: Settings,
  today: LocalDate,
): Promise<Books> {
  const [accounts, groups, categories, tags, links, rates] = await Promise.all([
    listAccounts(db),
    selectAll(db, categoryGroupsTable, '', [], '"order"'),
    selectAll(db, categoriesTable),
    selectAll(db, tagsTable),
    selectAll(db, transferLinksTable),
    loadRates(db),
  ]);
  const { ctx, credits, purchases, moneyBack } = await loadCounting(
    db,
    settings,
    categories,
    links,
  );
  return {
    db,
    settings,
    today,
    currency: settings.primaryCurrency,
    accounts,
    groups,
    categories,
    tags,
    rates,
    treatment: ctx,
    credits,
    purchases,
    cameBack: moneyBackByLine(credits, ctx),
    moneyBack,
    links,
  };
}

interface Found {
  lines: string[];
  filter?: Partial<TransactionFilter>;
}

/** Said to the AI in place of a result, so it can ask again. */
class NotThere extends Error {}

const LINES = 40;
/** Room for one result in what is sent to the AI. */
export const FOUND_MAX = 6000;

const totalOf = (b: Books, amount: MinorUnits) => formatMoney(amount, b.currency);
const toMain = (b: Books, amount: MinorUnits, currency: CurrencyCode, date?: LocalDate) =>
  convertAmount(
    amount,
    currency,
    b.currency,
    b.rates,
    date ? { mode: 'on', date } : { mode: 'latest' },
  );

/** The first lines, and how many there were more. */
function atMost(lines: string[], limit = LINES): string[] {
  return lines.length <= limit
    ? lines
    : [...lines.slice(0, limit), `(${lines.length - limit} more not shown)`];
}

const noRates = (n: number) =>
  n > 0
    ? [`${n} more could not be added up, because an exchange rate is missing.`]
    : ([] as string[]);

// ---------------------------------------------------------------------------
// Names and dates
// ---------------------------------------------------------------------------

/** The ones a name stands for: the exact one, or else all that have it in their name. */
function named<T extends { name: string }>(list: readonly T[], name: string): T[] {
  const want = name.toLowerCase();
  const exact = list.filter((x) => x.name.toLowerCase() === want);
  return exact.length > 0 ? exact : list.filter((x) => x.name.toLowerCase().includes(want));
}

const list = (items: readonly { name: string }[]) =>
  items.length > 0 ? items.map((i) => i.name).join(', ') : 'none';

function accountsNamed(b: Books, name: string) {
  const found = named(b.accounts, name);
  if (found.length === 0)
    throw new NotThere(`There is no account called "${name}". Accounts: ${list(b.accounts)}.`);
  return found;
}

function categoriesNamed(b: Books, name: string): Id[] {
  if (/^(no category|uncategori[sz]ed|none)$/i.test(name)) return [UNCATEGORIZED];
  const found = named(b.categories, name);
  if (found.length > 0) return found.map((c) => c.id);
  const groups = new Set(named(b.groups, name).map((g) => g.id));
  const inside = b.categories.filter((c) => groups.has(c.groupId));
  if (inside.length === 0)
    throw new NotThere(`There is no category called "${name}". Categories: ${list(b.categories)}.`);
  return inside.map((c) => c.id);
}

function tagsNamed(b: Books, name: string) {
  const found = named(b.tags, name);
  if (found.length === 0)
    throw new NotThere(`There is no tag called "${name}". Tags: ${list(b.tags)}.`);
  return found;
}

const categoryName = (b: Books, id: Id | null) =>
  (id && b.treatment.categoriesById.get(id)?.name) || 'No category';
const accountName = (b: Books, id: Id | null) =>
  b.accounts.find((a) => a.id === id)?.name ?? 'an account no longer there';

/** "Jan 1 to Dec 25, 2026", "December 2026" or "2026", for people to read. */
export function rangeText(from: LocalDate | null, to: LocalDate | null): string {
  const long = (d: LocalDate) => `${formatShortDate(d)}, ${d.slice(0, 4)}`;
  if (!from && !to) return 'all dates';
  if (!to) return `since ${long(from!)}`;
  if (!from) return `until ${long(to)}`;
  if (from === to) return long(from);
  const year = from.slice(0, 4);
  if (from === `${year}-01-01` && to === `${year}-12-31`) return year;
  const month = monthOf(from);
  if (from === firstDayOfMonth(month) && to === lastDayOfMonth(month)) return formatMonth(month);
  return `${year === to.slice(0, 4) ? formatShortDate(from) : long(from)} to ${long(to)}`;
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

interface Picked {
  rows: Transaction[];
  /** The same for adding up: with what came back for them, and nothing that came back for others. */
  counted: Transaction[];
  filter: Partial<TransactionFilter>;
  /** There were more than are read at once. */
  cut: boolean;
}

const ROWS = 5000;

/** The transactions a look-up is about. Words are looked for in the same places as on the Transactions page. */
async function pick(b: Books, q: Lookup): Promise<Picked> {
  const where = ['is_split_parent = 0'];
  const params: string[] = [];
  const filter: Partial<TransactionFilter> = {};
  const add = (sql: string, ...values: string[]) => {
    where.push(sql);
    params.push(...values);
  };
  const anyOf = (ids: readonly Id[]) => JSON.stringify(ids);
  const tagged =
    'EXISTS (SELECT 1 FROM json_each(tag_ids) AS t WHERE t.value IN (SELECT value FROM json_each(?)))';

  if (q.text) {
    for (const word of q.text.toLowerCase().split(/\s+/).slice(0, 6)) {
      const like = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
      const having = (items: readonly { id: Id; name: string }[]) =>
        anyOf(items.filter((i) => i.name.toLowerCase().includes(word)).map((i) => i.id));
      add(
        `(name LIKE ? ESCAPE '\\' OR raw_name LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
          OR category_id IN (SELECT value FROM json_each(?))
          OR account_id IN (SELECT value FROM json_each(?)) OR ${tagged})`,
        like,
        like,
        like,
        having(b.categories),
        having(b.accounts),
        having(b.tags),
      );
    }
    filter.text = q.text;
  }
  if (q.category) {
    const ids = categoriesNamed(b, q.category);
    if (ids[0] === UNCATEGORIZED) add('category_id IS NULL');
    else add('category_id IN (SELECT value FROM json_each(?))', anyOf(ids));
    filter.categoryIds = ids;
  }
  if (q.tag) {
    const tags = tagsNamed(b, q.tag);
    add(tagged, anyOf(tags.map((t) => t.id)));
    filter.tagIds = tags.map((t) => t.id);
  }
  if (q.account) {
    const accounts = accountsNamed(b, q.account);
    add('account_id IN (SELECT value FROM json_each(?))', anyOf(accounts.map((a) => a.id)));
    filter.accountIds = accounts.map((a) => a.id);
  }
  if (q.from) {
    add('date >= ?', q.from);
    filter.from = q.from;
  }
  if (q.to) {
    add('date <= ?', q.to);
    filter.to = q.to;
  }
  if (q.only) filter.direction = q.only === 'income' ? 'in' : 'out';
  const rows = await selectAll(
    b.db,
    transactionsTable,
    where.join(' AND '),
    params,
    `date DESC, created_at DESC LIMIT ${ROWS}`,
  );
  const own = q.only ? rows.filter((t) => reportTreatment(t, b.treatment).kind === q.only) : rows;
  return {
    rows: own,
    counted: withMoneyBack(own, b.credits, b.treatment),
    filter,
    cut: rows.length === ROWS,
  };
}

const sumUp = (b: Books, rows: readonly Transaction[]): SpendingSummary =>
  summarizeSpending(rows, b.treatment, {
    from: '0000-01-01',
    to: '9999-12-31',
    currency: b.currency,
    rates: b.rates,
  });

/** Why a transaction is in neither spending nor income. */
const NOT_COUNTED: Partial<Record<TreatmentReason, string>> = {
  excluded_by_user: 'left out by hand',
  pending_excluded: 'still pending',
  linked_transfer: 'between their own accounts',
  transfer: 'a transfer',
  card_payment: 'a card payment',
  loan_principal: 'paying off a loan',
  investment_contribution: 'moved into investments',
  transfer_category: 'a transfer',
  money_back: 'money back for a purchase that is left out',
  cash_back: 'cash back taken out of a card',
};

/** What came back for a purchase, or the purchase an entry came back for. */
function moneyBackNote(b: Books, t: Transaction): string[] {
  const line = moneyBackLine(t, b.treatment);
  if (line && reportTreatment(t, b.treatment).kind === 'spending') {
    const place = moneyBackPlace(t, b.treatment)!;
    const purchase = b.purchases.get(place.purchaseId!);
    return [`money back for ${purchase?.name ?? 'a purchase'} of ${place.date}, counted there`];
  }
  const back = b.cameBack.get(t.id) ?? 0;
  const coming = b.moneyBack
    .filter((m) => m.status === 'expected' && m.purchaseId === (t.splitParentId ?? t.id))
    .reduce((sum, m) => sum + m.amount, 0);
  return [
    ...(back > 0
      ? [
          `${formatMoney(back, t.currency)} came back, so it cost ${formatMoney(-t.amount - back, t.currency)}`,
        ]
      : []),
    ...(coming > 0 ? [`${formatMoney(coming, t.currency)} still expected back`] : []),
  ];
}

function transactionLine(b: Books, t: Transaction): string {
  const parts = [t.date, t.name || t.rawName, formatMoney(t.amount, t.currency)];
  if (t.originalCurrency !== t.currency)
    parts[2] += ` (${formatMoney(t.originalAmount, t.originalCurrency)})`;
  const person = personOn(t);
  const who = person && b.tags.find((tag) => tag.id === person)?.name;
  if (who)
    parts.push(`not counted: ${isSomeonesShare(t) ? `the part of ${who}` : `settled with ${who}`}`);
  else {
    const as = reportTreatment(t, b.treatment);
    const why = as.kind === 'excluded' ? NOT_COUNTED[as.reason] : undefined;
    if (why) parts.push(`not counted: ${why}`);
    else parts.push(categoryName(b, t.categoryId));
  }
  parts.push(accountName(b, t.accountId));
  parts.push(...moneyBackNote(b, t));
  if (t.pending) parts.push('pending');
  const tags = b.tags.filter((tag) => t.tagIds.includes(tag.id) && !isPersonTag(tag.id));
  if (tags.length > 0) parts.push(`tags: ${list(tags)}`);
  if (t.notes) parts.push(`note: ${t.notes.slice(0, 120)}`);
  return parts.join(' | ');
}

/** Parts of one purchase count as one. */
const howMany = (rows: readonly Transaction[]) =>
  new Set(rows.map((t) => t.splitParentId ?? t.id)).size;

async function transactions(b: Books, q: Lookup): Promise<Found> {
  const { rows, counted, filter, cut } = await pick(b, q);
  const sum = sumUp(b, counted);
  const n = howMany(rows);
  if (n === 0) return { lines: ['None found.'] };
  const size = (t: Transaction) => Math.abs(toMain(b, t.amount, t.currency, t.date) ?? t.amount);
  if (q.order === 'oldest') rows.reverse();
  if (q.order === 'largest') rows.sort((x, y) => size(y) - size(x));
  return {
    lines: [
      `${n} found${cut ? ' (the newest ones only, there are more)' : ''}. Spending ${totalOf(b, sum.spending)}, income ${totalOf(b, sum.income)}.`,
      ...noRates(sum.missingRate),
      `Each is: date | name | amount, minus is money out | category | account. ${q.order === 'largest' ? 'Largest' : q.order === 'oldest' ? 'Oldest' : 'Newest'} first:`,
      ...atMost(rows.map((t) => transactionLine(b, t))),
    ],
    filter,
  };
}

async function review(b: Books): Promise<Found> {
  const waiting = await toReview(b.db, b);
  if (waiting.length === 0)
    return {
      lines: [
        b.settings.askAbout === 'nothing'
          ? 'Nothing. They chose to be asked about nothing, in Settings, What to ask me about.'
          : 'Nothing needs a look.',
      ],
    };
  return {
    lines: [
      `${waiting.length} to look at. They count in every total already. Each is: date | name | amount, minus is money out | category | account | why it is asked. Newest first:`,
      ...atMost(
        waiting.map(
          ({ txn, question }) => `${transactionLine(b, txn)} | ${question?.text ?? 'new'}`,
        ),
      ),
    ],
    filter: { flags: ['unreviewed'] },
  };
}

async function spending(b: Books, q: Lookup): Promise<Found> {
  const { counted: rows, filter, cut } = await pick(b, q);
  const all = sumUp(b, rows);
  const byId = new Map(rows.map((t) => [t.id, t]));
  const by = q.by ?? 'category';
  const keysOf = (t: Transaction): string[] => {
    switch (by) {
      case 'category':
        return [categoryName(b, t.categoryId)];
      case 'shop':
        return [t.name || t.rawName];
      case 'account':
        return [accountName(b, t.accountId)];
      case 'month':
        return [monthOf(t.date)];
      case 'tag': {
        const tags = plainTags(b.tags).filter((tag) => t.tagIds.includes(tag.id));
        return tags.length > 0 ? tags.map((tag) => tag.name) : ['No tag'];
      }
    }
  };
  const groups = new Map<string, Transaction[]>();
  for (const t of rows) {
    const kind = reportTreatment(t, b.treatment).kind;
    if (kind === 'excluded' || (kind === 'income' && by !== 'month')) continue;
    // Money back goes with its purchase, whatever shop, day or card it came with.
    const line = moneyBackLine(t, b.treatment);
    for (const key of keysOf((line && byId.get(line.id)) ?? t)) {
      const group = groups.get(key);
      if (group) group.push(t);
      else groups.set(key, [t]);
    }
  }
  const sums = [...groups].map(([key, group]) => ({
    key,
    n: howMany(group.filter((t) => !moneyBackLine(t, b.treatment))),
    ...sumUp(b, group),
  }));
  sums.sort((x, y) => (by === 'month' ? x.key.localeCompare(y.key) : y.spending - x.spending));
  return {
    lines: [
      `Spending ${totalOf(b, all.spending)}, income ${totalOf(b, all.income)}, so ${totalOf(b, Math.abs(all.net))} ${all.net < 0 ? 'more went out than came in' : 'was kept'}.${cut ? ' Only the newest transactions were read, there are more.' : ''}`,
      ...noRates(all.missingRate),
      ...atMost(
        sums.map((s) =>
          by === 'month'
            ? `${s.key}: spending ${totalOf(b, s.spending)}, income ${totalOf(b, s.income)}`
            : `${s.key}: ${totalOf(b, s.spending)} in ${s.n}`,
        ),
      ),
    ],
    filter,
  };
}

// ---------------------------------------------------------------------------
// Budgets, bills and the plan
// ---------------------------------------------------------------------------

/** The month a chain of carried-over budgets began. */
function chainStart(month: YearMonth, budgets: readonly CategoryBudget[]): YearMonth {
  const lines = new Map(budgets.map((x) => [`${x.month}|${x.categoryId}`, x]));
  let start = month;
  for (const x of budgets) {
    if (x.month !== month) continue;
    let m = addMonthsToMonth(month, -1);
    while (lines.get(`${m}|${x.categoryId}`)?.rollover) {
      if (m < start) start = m;
      m = addMonthsToMonth(m, -1);
    }
  }
  return start;
}

async function budgets(b: Books, q: Lookup): Promise<Found> {
  const month = monthOf(q.from ?? b.today);
  const all = await selectAll(b.db, budgetsTable, 'month <= ?', [month]);
  if (!all.some((x) => x.month === month)) return { lines: ['No budgets are set for that month.'] };
  const end = lastDayOfMonth(month) < b.today ? lastDayOfMonth(month) : b.today;
  const rows = await selectAll(b.db, transactionsTable, 'date BETWEEN ? AND ?', [
    firstDayOfMonth(chainStart(month, all)),
    end,
  ]);
  const counted = withMoneyBack(rows, b.credits, b.treatment);
  const result = computeBudgetMonth({
    month,
    budgets: all,
    currency: b.currency,
    spentByCategory: (m) =>
      summarizeSpending(counted, b.treatment, {
        from: firstDayOfMonth(m),
        to: lastDayOfMonth(m) < end ? lastDayOfMonth(m) : end,
        currency: b.currency,
        rates: b.rates,
      }).byCategory,
    budgetAmount: (x) => toMain(b, x.amount, x.currency) ?? 0,
  });
  const left = (n: MinorUnits) => (n < 0 ? `${totalOf(b, -n)} over` : `${totalOf(b, n)} left`);
  return {
    lines: [
      `All budgets: planned ${totalOf(b, result.totalBudgeted)}, spent ${totalOf(b, result.totalSpent)}. Spent where there is no budget: ${totalOf(b, result.unbudgetedSpent)}.`,
      ...result.lines
        .sort((x, y) => y.budgeted - x.budgeted)
        .map(
          (l) =>
            `${categoryName(b, l.categoryId)}: planned ${totalOf(b, l.budgeted)}${l.rolledOver ? `, carried over ${totalOf(b, l.rolledOver)}` : ''}, spent ${totalOf(b, l.spent)}, ${left(l.available)}`,
        ),
    ],
  };
}

/** Purchases shared with others and payments from them, with every part of each. */
function sharedRows(b: Books): Promise<Transaction[]> {
  const theirs = `kind = 'transfer' AND tag_ids LIKE '%"${PERSON_TAG_PREFIX.replaceAll('_', '\\_')}%' ESCAPE '\\'`;
  const wholes = `SELECT split_parent_id FROM transactions WHERE ${theirs} AND split_parent_id IS NOT NULL`;
  return selectAll(
    b.db,
    transactionsTable,
    `(${theirs}) OR id IN (${wholes}) OR split_parent_id IN (${wholes})`,
  );
}

/** What changed in the price, newest first: "$13.99 until 2026-05-02". */
function pricesBefore(item: RecurringItem): string[] {
  const out: string[] = [];
  const h = item.priceHistory;
  for (let i = h.length - 2; i >= 0 && out.length < 2; i -= 1)
    if (h[i]!.amount !== h[i + 1]!.amount)
      out.push(`${formatMoney(Math.abs(h[i]!.amount), item.currency)} until ${h[i]!.date}`);
  return out;
}

async function bills(b: Books): Promise<Found> {
  const items = await selectAll(b.db, recurringTable, "kind <> 'transfer'");
  if (items.length === 0) return { lines: ['No bills, subscriptions or regular income yet.'] };
  const rules = (b.settings.sharing ?? NO_SHARING).rules;
  const rows = rules.length > 0 ? await sharedRows(b) : [];
  const parts = billParts(items, rules, sharedCosts(rows, b.tags), rows, b.today);
  const hidden = new Set(b.accounts.filter((a) => a.hidden).map((a) => a.id));
  const coming = recurringForecast(
    asMine(items, parts).filter((i) => !i.accountId || !hidden.has(i.accountId)),
    b.today,
    30,
  );
  const line = (i: RecurringItem) => {
    const mine = parts.get(i.id);
    return [
      i.name,
      i.kind,
      `${i.isVariable ? 'about ' : ''}${formatMoney(Math.abs(i.expectedAmount), i.currency)} ${i.frequency}`,
      ...(mine === undefined ? [] : [`their own part ${formatMoney(Math.abs(mine), i.currency)}`]),
      i.status !== 'active' ? i.status : i.nextDueDate ? `next ${i.nextDueDate}` : 'no next date',
      ...(i.lastDate ? [`last ${i.lastDate}`] : []),
      ...(i.isVariable ? [] : pricesBefore(i).map((p) => `was ${p}`)),
      ...(i.decision === 'cancel' ? ['they want to cancel it'] : []),
      ...(i.accountId ? [accountName(b, i.accountId)] : []),
    ].join(' | ');
  };
  const when = (i: RecurringItem) => (i.status === 'active' ? (i.nextDueDate ?? '9998') : '9999');
  return {
    lines: [
      ...coming.totals.map((t) =>
        [
          `In the next 30 days (${t.currency}): bills and subscriptions ${t.billsAndSubscriptions.formatted}, income ${t.income.formatted}.`,
          t.nextIncome
            ? `Due before the next income on ${t.nextIncome}: ${t.dueBeforeIncome!.formatted}.`
            : 'No income is expected in that time.',
          `Active subscriptions cost ${t.annualSubscriptions.formatted} a year.`,
        ].join(' '),
      ),
      'Each is: name | kind | amount and how often | next date | last date | earlier prices | account:',
      ...atMost(items.sort((x, y) => when(x).localeCompare(when(y))).map(line), 60),
    ],
  };
}

async function plan(b: Books): Promise<Found> {
  const p = await currentPlan(b.db, b.settings, b.today, b.currency);
  if (p.missingPlanningRates.length > 0 || p.transactionsWithoutRate > 0)
    return { lines: ['An exchange rate is missing, so this month cannot be worked out.'] };
  return {
    lines: [
      `Income ${p.income!.formatted} (${p.incomeFrom}): ${p.received!.formatted} came in so far, ${p.payToCome!.formatted} of pay still to come.`,
      `Bills and subscriptions ${p.bills!.formatted}, of which ${p.billsPaid!.formatted} is paid. Set aside for bills that come less often: ${p.setAsideForRareBills!.formatted}. Planned costs not paid yet: ${p.plannedCosts!.formatted}. Savings: ${p.savingsSet ? p.savings!.formatted : 'not set'}.`,
      `Spent so far outside bills: ${p.spentOutsideBills!.formatted}.`,
      p.remaining
        ? `That leaves ${p.canSpend!.formatted} to spend this month, and ${p.remaining.formatted} of it is left.`
        : 'No income is known for this month, so what is left cannot be worked out.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Net worth and investments
// ---------------------------------------------------------------------------

/** At most this many points: a longer time is shown in bigger steps. */
const POINTS = 36;

async function netWorth(b: Books, q: Lookup): Promise<Found> {
  const counted = b.accounts.filter(
    (a) => a.includeInNetWorth && a.manualBalance?.currentKnown !== false,
  );
  if (counted.length === 0) return { lines: ['No accounts with a balance yet.'] };
  const giftCards = await countedGiftCards(b.db, b.settings);
  const owed = new Set(
    counted.filter((a) => classifyAccountType(a.type) === 'liability').map((a) => a.id),
  );
  const kinds = new Map<string, number>();
  let now = 0;
  let missing = 0;
  let cardsMissing = 0;
  for (const [currency, amount] of giftCardsWorth(giftCards, b.today)) {
    const v = toMain(b, amount, currency);
    if (v === null) cardsMissing += 1;
    else {
      kinds.set('gift cards', (kinds.get('gift cards') ?? 0) + v);
      now += v;
    }
  }
  for (const a of counted) {
    const v = toMain(b, a.balance, a.currency);
    if (v === null) {
      missing += 1;
      continue;
    }
    const kind = `${owed.has(a.id) ? 'owed on ' : ''}${a.type.replaceAll('_', ' ')}`;
    kinds.set(kind, (kinds.get(kind) ?? 0) + v);
    now += owed.has(a.id) ? -v : v;
  }

  const to = monthOf(q.to && q.to < b.today ? q.to : b.today);
  const from = q.from ? monthOf(q.from) : addMonthsToMonth(to, -11);
  const readings = await b.db
    .prepare(
      `SELECT account_id AS id, substr(date, 1, 7) AS month, balance, currency, MAX(date) AS day
       FROM balance_snapshots WHERE date <= ? GROUP BY account_id, month ORDER BY month`,
    )
    .bind(lastDayOfMonth(to))
    .all<{ id: string; month: string; balance: number; currency: string }>();
  const byAccount = new Map(counted.map((a) => [a.id, null as MinorUnits | null]));
  const points: string[] = [];
  let next = 0;
  const rows = readings.results;
  const months: YearMonth[] = [];
  for (let m = from; m <= to; m = addMonthsToMonth(m, 1)) months.push(m);
  const step = Math.ceil(months.length / POINTS);
  for (const [i, m] of months.entries()) {
    // An account keeps its last known balance until there is a newer one.
    for (; next < rows.length && rows[next]!.month <= m; next += 1) {
      const r = rows[next]!;
      if (byAccount.has(r.id)) byAccount.set(r.id, toMain(b, r.balance, r.currency));
    }
    const values = [...byAccount].filter(([, v]) => v !== null);
    if (values.length === 0 || (months.length - 1 - i) % step !== 0) continue;
    const sum = values.reduce(
      (s, [id, v]) => s + (owed.has(id) ? -v! : v!),
      giftCardsTotal(giftCards, lastDayOfMonth(m), (n, currency) => toMain(b, n, currency)),
    );
    points.push(`${m}: ${totalOf(b, m === monthOf(b.today) ? now : sum)}`);
  }
  return {
    lines: [
      `Net worth now: ${totalOf(b, now)}. ${[...kinds].map(([k, v]) => `${k} ${totalOf(b, v)}`).join(', ')}.`,
      ...(missing > 0
        ? [`${missing} accounts are left out, because an exchange rate is missing.`]
        : []),
      ...(cardsMissing > 0
        ? ['Some gift cards are left out, because an exchange rate is missing.']
        : []),
      ...(points.length > 0
        ? ['At the end of each month (this month so far):', ...points]
        : ['There are no earlier balances from that time.']),
    ],
  };
}

/** What cards and loans ask for, and how the next due date of each stands. */
async function debts(b: Books): Promise<Found> {
  const owed = b.accounts.filter(
    (a) =>
      !a.hidden &&
      classifyAccountType(a.type) === 'liability' &&
      a.manualBalance?.currentKnown !== false,
  );
  if (owed.length === 0) return { lines: ['No credit cards or loans yet.'] };
  const ids = JSON.stringify(owed.map((a) => a.id));
  // A due date that was missed, the payments before it and what was owed then.
  const since = addDays(b.today, -DEBT_PAYMENT_DAYS - 40);
  const [rows, readings] = await Promise.all([
    selectAll(
      b.db,
      transactionsTable,
      'account_id IN (SELECT value FROM json_each(?)) AND amount > 0 AND date >= ?',
      [ids, since],
    ),
    selectAll(
      b.db,
      balanceSnapshotsTable,
      'account_id IN (SELECT value FROM json_each(?)) AND date >= ?',
      [ids, since],
      'date DESC',
    ),
  ]);
  const lines = owed.map((account) => {
    const money = (n: MinorUnits) => formatMoney(n, account.currency);
    const terms = b.settings.debtTerms?.[account.id];
    const facts = debtFacts(account, terms, b.today);
    const due = debtDue({
      account,
      facts,
      terms,
      payments: rows.filter(
        (t) => t.accountId === account.id && isDebtPayment(t, account.type, b.treatment),
      ),
      owedOn: (day) =>
        readings.find((r) => r.accountId === account.id && r.date <= day)?.balance ?? null,
      today: b.today,
    });
    return [
      `${account.name} (${account.type.replaceAll('_', ' ')})`,
      `${money(account.balance)} owed`,
      ...(facts.rate === null ? [] : [`${facts.rate}% interest a year`]),
      ...(facts.minimum === null ? [] : [`at least ${money(facts.minimum)} a month`]),
      due === null
        ? facts.due === null
          ? 'no due date is known'
          : 'nothing to pay now'
        : due.state === 'late'
          ? `was due ${due.date}, no payment seen`
          : `due ${due.date}, ${
              due.state === 'paid'
                ? `paid ${money(due.paid)}`
                : due.paid > 0
                  ? `only ${money(due.paid)} paid`
                  : 'not paid yet'
            }`,
      ...(due?.statementLeft
        ? [`${money(due.statementLeft)} of the last statement is still to pay`]
        : []),
      ...(terms?.autopay ? ['it is paid automatically'] : []),
    ].join(' | ');
  });
  const values = owed.map((a) => toMain(b, a.balance, a.currency));
  const total = values.reduce<MinorUnits>((s, v) => s + (v ?? 0), 0);
  return {
    lines: [
      `Owed in all: ${totalOf(b, total)}.${values.includes(null) ? ' Some are left out of that, because an exchange rate is missing.' : ''}`,
      ...atMost(lines),
    ],
  };
}

const matching = (text: string | null, ...fields: (string | null | undefined)[]) => {
  const want = text?.toLowerCase().split(/\s+/) ?? [];
  const all = fields.filter(Boolean).join(' ').toLowerCase();
  return want.every((w) => all.includes(w));
};

async function investments(b: Books, q: Lookup): Promise<Found> {
  const [holdings, securities, lots] = await Promise.all([
    selectAll(b.db, holdingsTable),
    selectAll(b.db, securitiesTable),
    selectAll(b.db, taxLotsTable),
  ]);
  const byId = new Map(securities.map((s) => [s.id, s]));
  const held = holdings
    .map((h) => ({ h, s: byId.get(h.securityId), sum: summarizePosition(h, lots, b.today) }))
    .filter((p) => matching(q.text, p.s?.symbol, p.s?.name))
    .map((p) => ({ ...p, value: toMain(b, p.h.marketValue, p.h.currency) }))
    .sort((x, y) => (y.value ?? 0) - (x.value ?? 0));
  if (held.length === 0) return { lines: [q.text ? 'Not held.' : 'Nothing is held.'] };
  const known = held.filter((p) => p.sum.costKnown);
  const gain = known.reduce((s, p) => s + (toMain(b, p.sum.unrealized, p.h.currency) ?? 0), 0);
  const line = ({ h, s, sum }: (typeof held)[number]) => {
    const money = (n: MinorUnits) => formatMoney(n, h.currency);
    const pct = sum.unrealizedPct === null ? '' : ` (${(sum.unrealizedPct * 100).toFixed(1)}%)`;
    return [
      `${s?.symbol ?? h.securityId}${s?.name ? ` ${s.name}` : ''}`,
      `${h.quantity} at ${h.price}`,
      `value ${money(h.marketValue)}`,
      sum.costKnown
        ? `cost ${money(sum.costBasis)}, gain ${money(sum.unrealized)}${pct}`
        : 'cost not known',
      accountName(b, h.accountId),
    ].join(' | ');
  };
  return {
    lines: [
      `Worth ${totalOf(
        b,
        held.reduce((s, p) => s + (p.value ?? 0), 0),
      )} in all${known.length > 0 ? `, gain ${totalOf(b, gain)}${known.length < held.length ? ' without those whose cost is not known' : ''}` : ''}.`,
      ...atMost(
        held.flatMap((p) => [
          line(p),
          ...(q.text
            ? p.sum.lots.map(
                ({ lot, perf }) =>
                  `  bought ${lot.acquiredOn}: ${lot.quantity}, cost ${formatMoney(lot.costBasis, lot.currency)}, gain ${formatMoney(perf.gain, lot.currency)}, ${perf.term === 'long' ? 'long' : 'short'}-term`,
              )
            : []),
        ]),
        60,
      ),
    ],
  };
}

async function trades(b: Books, q: Lookup): Promise<Found> {
  const [activities, securities] = await Promise.all([
    selectAll(b.db, activitiesTable, '', [], 'date DESC'),
    selectAll(b.db, securitiesTable),
  ]);
  const byId = new Map(securities.map((s) => [s.id, s]));
  const wanted = (securityId: Id | null) => {
    const s = securityId ? byId.get(securityId) : undefined;
    return matching(q.text, s?.symbol, s?.name);
  };
  const during = (d: LocalDate) => d >= (q.from ?? '') && d <= (q.to ?? '9999');
  const symbol = (id: Id | null) => (id ? (byId.get(id)?.symbol ?? id) : 'cash');
  const mine = activities.filter((a) => wanted(a.securityId));
  const shown = mine.filter((a) => during(a.date));
  // Working out what a sale earned takes everything that was bought before it.
  const sales = resultsFromActivities(mine).realized.filter((r) => during(r.soldOn));
  if (shown.length === 0) return { lines: ['None found.'] };

  const kinds = new Map<string, number>();
  for (const a of shown)
    kinds.set(a.type, (kinds.get(a.type) ?? 0) + (toMain(b, a.amount, a.currency, a.date) ?? 0));
  const bySymbol = new Map<string, { long: number; short: number }>();
  for (const r of sales) {
    const sum = bySymbol.get(symbol(r.securityId)) ?? { long: 0, short: 0 };
    sum[r.term] += toMain(b, r.gain, r.currency, r.soldOn) ?? 0;
    bySymbol.set(symbol(r.securityId), sum);
  }
  const all = [...bySymbol.values()];
  const long = all.reduce((s, x) => s + x.long, 0);
  const short = all.reduce((s, x) => s + x.short, 0);
  return {
    lines: [
      `In all, minus is money paid: ${[...kinds].map(([k, v]) => `${k.replaceAll('_', ' ')} ${totalOf(b, v)}`).join(', ')}.`,
      ...(sales.length > 0
        ? [
            `Gains from sales, first bought is first sold: ${totalOf(b, long + short)} (long-term ${totalOf(b, long)}, short-term ${totalOf(b, short)}).`,
            ...atMost(
              [...bySymbol]
                .sort(([, x], [, y]) => y.long + y.short - x.long - x.short)
                .map(([s, x]) => `${s}: ${totalOf(b, x.long + x.short)}`),
              20,
            ),
          ]
        : []),
      'Each, newest first:',
      ...atMost(
        shown.map((a) =>
          [
            a.date,
            a.type.replaceAll('_', ' '),
            symbol(a.securityId),
            ...(a.quantity ? [`${a.quantity}${a.price ? ` at ${a.price}` : ''}`] : []),
            formatMoney(a.amount, a.currency),
            accountName(b, a.accountId),
          ].join(' | '),
        ),
      ),
    ],
  };
}

// ---------------------------------------------------------------------------
// Receipts, shared costs, goals and cards
// ---------------------------------------------------------------------------

async function receipts(b: Books, q: Lookup): Promise<Found> {
  const within = (column: string) => ({
    where: [q.from && `${column} >= ?`, q.to && `${column} <= ?`].filter(Boolean).join(' AND '),
    params: [q.from, q.to].filter((d): d is string => d !== null),
  });
  const [slips, orders] = await Promise.all([
    selectAll(
      b.db,
      receiptsTable,
      within('date').where,
      within('date').params,
      'date DESC LIMIT 500',
    ),
    selectAll(
      b.db,
      ordersTable,
      within('ordered_on').where,
      within('ordered_on').params,
      'ordered_on DESC LIMIT 500',
    ),
  ]);
  const papers = [
    ...slips.map((r) => ({
      date: r.date ?? 'no date',
      from: `receipt from ${r.merchant ?? 'an unknown shop'}`,
      shop: r.merchant,
      total: r.total,
      currency: r.currency ?? b.currency,
      items: r.lineItems.map((i) => ({ name: i.description, amount: i.amount })),
    })),
    ...orders.map((o) => ({
      date: o.orderedOn,
      from: `${o.source[0]!.toUpperCase()}${o.source.slice(1)} order`,
      shop: o.source as string | null,
      total: o.total as MinorUnits | null,
      currency: o.currency,
      items: o.items.map((i) => ({
        name: i.quantity > 1 ? `${i.quantity} x ${i.title}` : i.title,
        amount: i.amount,
      })),
    })),
  ]
    .map((p) => ({
      ...p,
      // The shop's name asks for all of it, anything else for the items that fit.
      items: matching(q.text, p.shop) ? p.items : p.items.filter((i) => matching(q.text, i.name)),
      whole: matching(q.text, p.shop),
    }))
    .filter((p) => p.whole || p.items.length > 0)
    .sort((x, y) => y.date.localeCompare(x.date));
  if (papers.length === 0) return { lines: ['None found.'] };
  return {
    lines: [
      `${papers.length} found, newest first:`,
      ...atMost(
        papers.map((p) => {
          const money = (n: MinorUnits) => formatMoney(n, p.currency);
          const items = p.items.slice(0, 25).map((i) => `${i.name} ${money(i.amount)}`);
          const more = p.items.length - items.length;
          return `${p.date} | ${p.from}${p.total === null ? '' : ` | ${money(p.total)} in all`}: ${items.join('; ') || 'no single items'}${more > 0 ? `; and ${more} more` : ''}`;
        }),
        25,
      ),
    ],
  };
}

async function shared(b: Books, q: Lookup): Promise<Found> {
  const people = peopleIn(b.tags);
  if (people.length === 0) return { lines: ['Costs are not shared with anyone.'] };
  const costs = sharedCosts(await sharedRows(b), b.tags);
  const asked = q.text ? named(people, q.text) : people;
  if (asked.length === 0)
    throw new NotThere(`There is nobody called "${q.text}". People: ${list(people)}.`);
  return {
    lines: asked.flatMap((p) => {
      const account = costs.accounts.get(p.id);
      const owes = [...(account?.owes ?? [])].map(([currency, n]) =>
        n > 0
          ? `${p.name} owes them ${formatMoney(n, currency)}`
          : `they owe ${p.name} ${formatMoney(-n, currency)}`,
      );
      const line = owes.length > 0 ? owes.join(', and ') : `${p.name}: nothing is owed`;
      if (!q.text) return [line];
      return [
        `${line}. Newest first, plus adds to what ${p.name} owes:`,
        ...atMost(
          (account?.entries ?? []).map((e) => {
            const change = formatMoney(e.change, e.txn.currency, { sign: 'always' });
            return `${e.txn.date} | ${e.whole ? `${e.whole.name}, ${formatMoney(Math.abs(e.whole.amount), e.whole.currency)} in all` : `payment: ${e.txn.name}`} | ${change}`;
          }),
        ),
      ];
    }),
  };
}

async function goals(b: Books): Promise<Found> {
  const all = await selectAll(b.db, goalsTable);
  if (all.length === 0) return { lines: ['No goals yet.'] };
  const byId = new Map(b.accounts.map((a) => [a.id, a]));
  return {
    lines: all.map((g) => {
      const values = new Map<Id, MinorUnits>();
      for (const id of g.accountIds) {
        const a = byId.get(id);
        const v =
          a && a.manualBalance?.currentKnown !== false
            ? convertAmount(a.balance, a.currency, g.currency, b.rates)
            : null;
        if (v !== null) values.set(id, v);
      }
      const head = `${g.name} (${g.kind.replaceAll('_', ' ')}): `;
      const money = (n: MinorUnits) => formatMoney(n, g.currency);
      if (g.accountIds.length > 0 && values.size === 0)
        return `${head}target ${money(g.targetAmount)}, how far it is is not known`;
      const p = goalProgress(
        { ...g, accountIds: g.accountIds.filter((id) => values.has(id)) },
        (id) => values.get(id) ?? 0,
        monthOf(b.today),
      );
      return [
        `${head}${money(p.current)} of ${money(p.target)} (${Math.round(p.fraction * 100)}%)`,
        ...(g.targetDate ? [`by ${g.targetDate}`] : []),
        ...(p.monthlyNeeded === null ? [] : [`needs ${money(p.monthlyNeeded)} a month`]),
        ...(values.size < g.accountIds.length ? ['some of its accounts are not counted'] : []),
      ].join(', ');
    }),
  };
}

/** Never with the code: that spends the money on it. */
async function cards(b: Books): Promise<Found> {
  const all = await selectAll(
    b.db,
    passesTable,
    'archived = 0',
    [],
    'expires_on IS NULL, expires_on',
  );
  if (all.length === 0) return { lines: ['No gift cards or passes yet.'] };
  return {
    lines: atMost(
      all.map((p) => {
        const left = passBalance(p);
        return [
          `${p.name}${p.merchant && p.merchant !== p.name ? ` at ${p.merchant}` : ''} (${p.kind.replaceAll('_', ' ')})`,
          ...(left === null || !p.currency ? [] : [`${formatMoney(left, p.currency)} left`]),
          ...(p.expiresOn
            ? [`${p.expiresOn < b.today ? 'ran out' : 'runs out'} ${p.expiresOn}`]
            : []),
        ].join(', ');
      }),
    ),
  };
}

// ---------------------------------------------------------------------------
// One look-up
// ---------------------------------------------------------------------------

/** Dates for a look-up that needs some and got none. */
function withDates(b: Books, q: Lookup): Lookup {
  const ask = { ...q };
  if (ask.from && ask.to && ask.from > ask.to) [ask.from, ask.to] = [ask.to, ask.from];
  const open = !ask.from && !ask.to;
  switch (ask.kind) {
    case 'transactions':
      if (open && !ask.text && !ask.account && !ask.category && !ask.tag)
        ask.from = addDays(b.today, -89);
      break;
    case 'spending':
      if (!ask.from) ask.from = firstDayOfMonth(monthOf(ask.to ?? b.today));
      if (!ask.to) ask.to = b.today;
      break;
    case 'trades':
      if (open) ask.from = `${b.today.slice(0, 4)}-01-01`;
      break;
  }
  return ask;
}

/** What a look-up is, in words for people. The same look-up always has the same one. */
export function lookupLabel(b: Books, asked: Lookup): string {
  const q = withDates(b, asked);
  const range = rangeText(q.from, q.to);
  const about = q.text ? ` with "${q.text}"` : '';
  const person = q.tag && named(b.tags, q.tag).every((t) => isPersonTag(t.id));
  const which = [
    about,
    q.category ? ` in ${q.category}` : '',
    q.tag ? ` ${person ? 'shared with' : 'tagged'} ${q.tag}` : '',
    q.account ? ` on ${q.account}` : '',
  ].join('');
  switch (q.kind) {
    case 'transactions': {
      const what =
        q.only === 'spending' ? 'Purchases' : q.only === 'income' ? 'Income' : 'Transactions';
      return `${what}${which}, ${range}${q.order === 'largest' ? ', largest first' : ''}`;
    }
    case 'review':
      return 'Transactions to review';
    case 'spending':
      return `Spending by ${q.by ?? 'category'}${which}, ${range}`;
    case 'budgets':
      return `Budgets for ${formatMonth(monthOf(q.from ?? b.today))}`;
    case 'bills':
      return 'Bills, subscriptions and regular income';
    case 'plan':
      return `Spending plan for ${formatMonth(monthOf(b.today))}`;
    case 'net_worth':
      return q.from || q.to ? `Net worth, ${range}` : 'Net worth, last 12 months';
    case 'debts':
      return 'Credit cards and loans';
    case 'investments':
      return `Investments${about}`;
    case 'trades':
      return `Trades and dividends${about}, ${range}`;
    case 'receipts':
      return `Receipts and orders${about}, ${range}`;
    case 'shared':
      return q.text ? `Shared costs with ${q.text}` : 'Shared costs';
    case 'goals':
      return 'Goals';
    case 'cards':
      return 'Gift cards and passes';
  }
}

const RUN: Record<LookupKind, (b: Books, q: Lookup) => Promise<Found>> = {
  transactions,
  review,
  spending,
  budgets,
  bills,
  plan,
  net_worth: netWorth,
  debts,
  investments,
  trades,
  receipts,
  shared,
  goals,
  cards,
};

/** Does one look-up. What can't be found is said in the result, for the AI to try another way. */
export async function lookUp(b: Books, asked: Lookup): Promise<AskLookup> {
  const label = lookupLabel(b, asked);
  try {
    const { lines, filter } = await RUN[asked.kind](b, withDates(b, asked));
    // A plain hyphen for minus, which every model reads as one.
    let found = lines.join('\n').replaceAll('\u2212', '-');
    if (found.length > FOUND_MAX)
      found = `${found.slice(0, found.lastIndexOf('\n', FOUND_MAX - 40))}\n(the rest is left out)`;
    return { label, found, ...(filter ? { filter } : {}) };
  } catch (e) {
    if (e instanceof NotThere) return { label, found: e.message };
    throw e;
  }
}
