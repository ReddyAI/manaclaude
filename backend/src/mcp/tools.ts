import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  buildTreatmentContext,
  classifyAccountType,
  convertAmount,
  firstDayOfMonth,
  formatMoney,
  giftCardsWorth,
  lastDayOfMonth,
  monthOf,
  parseDateWithFormat,
  summarizeSpending,
  todayLocal,
  type Settings,
} from '@manaclaude/shared';
import { lookUp, lookupSchema, openBooks, type Lookup } from '../ai/lookups';
import type { Env } from '../env';
import { selectAll, selectOne } from '../db/table';
import {
  balanceSnapshotsTable,
  budgetsTable,
  categoriesTable,
  holdingsTable,
  recurringTable,
  securitiesTable,
  tagsTable,
  taxLotsTable,
  transactionsTable,
  transferLinksTable,
} from '../db/tables';
import { loadRates } from '../fx/service';
import { searchReceipts } from '../receipts/service';
import { listAccounts } from '../services/accounts';
import { addCashTransaction } from '../services/cash';
import { cashRequestKey } from '../services/cash-requests';
import { editTransaction } from '../services/edits';
import { countedGiftCards } from '../services/gift-cards';
import { linkManually } from '../services/links';
import { forecastItems, recurringForecast } from '../services/recurring-forecast';
import { currentPlan } from '../services/spending-plan';
import { getSettings } from '../services/settings';
import { getTransaction, listTransactions } from '../services/transactions';

export const READ_TOOLS = [
  'list_accounts',
  'search_transactions',
  'spending_summary',
  'budget_status',
  'holdings_with_lots',
  'net_worth_history',
  'list_recurring',
  'recurring_forecast',
  'spending_plan',
  'search_receipts',
  'search_items',
  'investment_activity',
  'shared_costs',
  'savings_goals',
  'gift_cards',
  'cards_and_loans',
] as const;

export const WRITE_TOOLS = [
  'categorize_transaction',
  'add_cash_transaction',
  'tag_transaction',
  'link_transfer',
] as const;

export interface McpAuthProps {
  userId: string;
  scopes: string[];
}

const ymd = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('Date as YYYY-MM-DD');
const month = z
  .string()
  .regex(/^\d{4}-\d{2}$/)
  .describe('Month as YYYY-MM');

function result(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data as Record<string, unknown>,
  };
}

function error(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

/** Money as both minor units and a formatted string, so an assistant can't misread cents. */
function amount(value: number, currency: string) {
  return { minor: value, currency, formatted: formatMoney(value, currency) };
}

const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/**
 * The MCP server for Sankar's own Claude and Perplexity accounts. Read tools
 * are always on. Write tools are a separate group, registered only when
 * Settings > MCP write tools is on AND the OAuth grant has the "write" scope;
 * they are marked as not read-only so the assistant asks before each call.
 */
export async function buildMcpServer(env: Env, props: McpAuthProps): Promise<McpServer> {
  const db = env.DB;
  const settings: Settings = await getSettings(db);
  const server = new McpServer(
    { name: 'passbook', version: '0.1.0' },
    {
      instructions:
        'Personal finance data for one person. Amounts come with minor units and a formatted string. Transfers between their own accounts and card payments are already left out of spending.',
    },
  );

  server.registerTool(
    'list_accounts',
    {
      title: 'List accounts',
      description: 'Accounts with type, currency and current balance. Unknown balances are null.',
      inputSchema: { includeHidden: z.boolean().optional() },
      annotations: READ,
    },
    async ({ includeHidden = false }) => {
      const accounts = await listAccounts(db, { includeHidden });
      return result({
        accounts: accounts.map((a) => ({
          id: a.id,
          name: a.name,
          institution: a.institutionName,
          type: a.type,
          subtype: a.subtype,
          classification: classifyAccountType(a.type),
          mask: a.mask,
          currency: a.currency,
          balance: a.manualBalance?.currentKnown === false ? null : amount(a.balance, a.currency),
          balanceAsOf: a.manualBalance?.currentKnown === false ? null : a.balanceAsOf,
        })),
      });
    },
  );

  server.registerTool(
    'search_transactions',
    {
      title: 'Search transactions',
      description: 'Find transactions by text, date range, account or category. Newest first.',
      inputSchema: {
        query: z.string().max(100).optional(),
        from: ymd.optional(),
        to: ymd.optional(),
        accountId: z.string().optional(),
        categoryId: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: READ,
    },
    async (args) => {
      const [txns, categories] = await Promise.all([
        listTransactions(db, {
          search: args.query,
          from: args.from,
          to: args.to,
          accountId: args.accountId,
          categoryId: args.categoryId,
          limit: args.limit ?? 50,
        }),
        selectAll(db, categoriesTable),
      ]);
      const names = new Map(categories.map((c) => [c.id, c.name]));
      return result({
        transactions: txns.map((t) => ({
          id: t.id,
          date: t.date,
          name: t.name,
          rawName: t.rawName,
          amount: amount(t.amount, t.currency),
          accountId: t.accountId,
          category: t.categoryId ? (names.get(t.categoryId) ?? t.categoryId) : null,
          categoryId: t.categoryId,
          pending: t.pending,
          linkedTransfer: Boolean(t.transferLinkId),
          notes: t.notes,
        })),
      });
    },
  );

  async function spendingFor(from: string, to: string) {
    const [txns, categories, links, rates] = await Promise.all([
      selectAll(db, transactionsTable, 'date >= ? AND date <= ?', [from, to]),
      selectAll(db, categoriesTable),
      selectAll(db, transferLinksTable),
      loadRates(db),
    ]);
    const ctx = buildTreatmentContext(settings.moneyPolicies, categories, links);
    return {
      summarize: (currency: string) => summarizeSpending(txns, ctx, { from, to, currency, rates }),
      categories,
    };
  }

  server.registerTool(
    'spending_summary',
    {
      title: 'Spending summary',
      description:
        'Spending and income for a date range, by category, in one currency (each transaction converted at its own day rate). Uses the money policies from Settings.',
      inputSchema: { from: ymd, to: ymd, currency: z.string().length(3).optional() },
      annotations: READ,
    },
    async ({ from, to, currency }) => {
      const cur = (currency ?? settings.primaryCurrency).toUpperCase();
      const { summarize, categories } = await spendingFor(from, to);
      const summary = summarize(cur);
      const names = new Map(categories.map((c) => [c.id, c.name]));
      return result({
        from,
        to,
        spending: amount(summary.spending, cur),
        income: amount(summary.income, cur),
        net: amount(summary.net, cur),
        byCategory: Object.entries(summary.byCategory)
          .sort((a, b) => b[1] - a[1])
          .map(([id, v]) => ({
            categoryId: id,
            category: names.get(id) ?? 'Uncategorized',
            amount: amount(v, cur),
          })),
        transactionsCounted: summary.counted,
        transactionsWithoutRate: summary.missingRate,
        policies: settings.moneyPolicies,
      });
    },
  );

  server.registerTool(
    'budget_status',
    {
      title: 'Budget status',
      description: 'Each category budget for a month: budgeted, spent, left.',
      inputSchema: { month: month.optional() },
      annotations: READ,
    },
    async (args) => {
      const m = args.month ?? monthOf(todayLocal());
      const budgets = await selectAll(db, budgetsTable, 'month = ?', [m]);
      const { summarize, categories } = await spendingFor(firstDayOfMonth(m), lastDayOfMonth(m));
      const summaries = new Map(
        [...new Set(budgets.map((b) => b.currency))].map((cur) => [cur, summarize(cur)]),
      );
      const names = new Map(categories.map((c) => [c.id, c.name]));
      return result({
        month: m,
        budgets: budgets.map((b) => {
          const cur = b.currency;
          const summary = summaries.get(cur)!;
          const spent = summary.byCategory[b.categoryId] ?? 0;
          return {
            categoryId: b.categoryId,
            category: names.get(b.categoryId) ?? b.categoryId,
            budgeted: amount(b.amount, b.currency),
            spent: amount(spent, cur),
            left: amount(b.amount - spent, cur),
            monthTransactionsWithoutRate: summary.missingRate,
            rollover: b.rollover,
          };
        }),
      });
    },
  );

  server.registerTool(
    'holdings_with_lots',
    {
      title: 'Holdings with tax lots',
      description:
        'Investment positions with quantity, price, value, cost basis and each open lot (acquired date, quantity, cost, short or long term).',
      inputSchema: { accountId: z.string().optional() },
      annotations: READ,
    },
    async ({ accountId }) => {
      const [holdings, securities, lots] = await Promise.all([
        selectAll(
          db,
          holdingsTable,
          accountId ? 'account_id = ?' : '',
          accountId ? [accountId] : [],
        ),
        selectAll(db, securitiesTable),
        selectAll(db, taxLotsTable),
      ]);
      const sec = new Map(securities.map((s) => [s.id, s]));
      const today = todayLocal();
      return result({
        holdings: holdings.map((h) => ({
          id: h.id,
          accountId: h.accountId,
          symbol: sec.get(h.securityId)?.symbol ?? h.securityId,
          name: sec.get(h.securityId)?.name ?? null,
          quantity: h.quantity,
          price: h.price,
          priceAsOf: h.priceAsOf,
          marketValue: amount(h.marketValue, h.currency),
          costBasis: h.costBasis === null ? null : amount(h.costBasis, h.currency),
          unrealizedGain:
            h.costBasis === null ? null : amount(h.marketValue - h.costBasis, h.currency),
          lots: lots
            .filter((l) => l.holdingId === h.id)
            .map((l) => ({
              acquiredOn: l.acquiredOn,
              quantity: l.quantity,
              costBasis: amount(l.costBasis, l.currency),
              term:
                Date.parse(today) - Date.parse(l.acquiredOn) > 365 * 86_400_000 ? 'long' : 'short',
              source: l.source,
            })),
        })),
      });
    },
  );

  server.registerTool(
    'net_worth_history',
    {
      title: 'Net worth history',
      description:
        'Net worth (assets minus liabilities) by date, converted to one currency with the rate of each date. giftCardsCounted says whether what is left on gift cards is part of it, which the user switches on in the app.',
      inputSchema: {
        from: ymd.optional(),
        to: ymd.optional(),
        currency: z.string().length(3).optional(),
      },
      annotations: READ,
    },
    async (args) => {
      const cur = (args.currency ?? settings.primaryCurrency).toUpperCase();
      const [allAccounts, snaps, rates, giftCards] = await Promise.all([
        listAccounts(db),
        selectAll(db, balanceSnapshotsTable, '', [], 'date'),
        loadRates(db),
        countedGiftCards(db, settings),
      ]);
      const accounts = allAccounts.filter(
        (a) => a.includeInNetWorth && a.manualBalance?.currentKnown !== false,
      );
      const byId = new Map(accounts.map((a) => [a.id, a]));
      const totals = new Map<string, { total: number | null; accountsWithoutRate: string[] }>();
      for (const s of snaps) {
        const acc = byId.get(s.accountId);
        if (!acc) continue;
        if ((args.from && s.date < args.from) || (args.to && s.date > args.to)) continue;
        const v = convertAmount(s.balance, s.currency, cur, rates, { mode: 'on', date: s.date });
        const point = totals.get(s.date) ?? { total: null, accountsWithoutRate: [] as string[] };
        if (v === null) point.accountsWithoutRate.push(acc.id);
        else
          point.total =
            (point.total ?? 0) + (classifyAccountType(acc.type) === 'liability' ? -v : v);
        totals.set(s.date, point);
      }
      for (const [date, point] of totals)
        for (const [currency, left] of giftCardsWorth(giftCards, date)) {
          const v = convertAmount(left, currency, cur, rates, { mode: 'on', date });
          if (v === null) point.accountsWithoutRate.push(`gift_cards_${currency}`);
          else if (point.total !== null) point.total += v;
        }
      let current = 0;
      const accountsWithoutRate: string[] = [];
      for (const a of accounts) {
        const v = convertAmount(a.balance, a.currency, cur, rates, { mode: 'latest' });
        if (v !== null) current += classifyAccountType(a.type) === 'liability' ? -v : v;
        else accountsWithoutRate.push(a.id);
      }
      const known = !accountsWithoutRate.length || accountsWithoutRate.length < accounts.length;
      for (const [currency, left] of giftCardsWorth(giftCards, todayLocal())) {
        const v = convertAmount(left, currency, cur, rates, { mode: 'latest' });
        if (v !== null) current += v;
        else accountsWithoutRate.push(`gift_cards_${currency}`);
      }
      return result({
        currency: cur,
        current: known ? amount(current, cur) : null,
        giftCardsCounted: settings.giftCardsInNetWorth === true,
        accountsWithoutRate,
        history: [...totals.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([date, { total, accountsWithoutRate }]) => ({
            date,
            netWorth: total === null ? null : amount(total, cur),
            accountsWithoutRate,
          })),
      });
    },
  );

  server.registerTool(
    'spending_plan',
    {
      title: 'Current monthly spending plan',
      description:
        'What is left to spend this month: income (set by hand, or what came in and the pay still to come) less bills and subscriptions, a share of bills that come less often than monthly, planned one-off costs, savings, and everything spent outside bills through today. Hidden accounts are excluded. savingsSet false means no savings amount was given. A null remaining amount means an exchange rate is missing or no income is known.',
      inputSchema: {
        currency: z
          .string()
          .regex(/^[a-zA-Z]{3}$/)
          .optional(),
      },
      annotations: READ,
    },
    async ({ currency = settings.primaryCurrency }) =>
      result(await currentPlan(db, settings, todayLocal(), currency.toUpperCase())),
  );

  server.registerTool(
    'recurring_forecast',
    {
      title: 'Upcoming bills and income',
      description:
        'Estimate active bills, subscriptions and income by currency for 1–90 days including the start date. Compare charges before and on the next income day. Past or missing dates are omitted from the calendar. Annual subscription costs include every active subscription, even those marked for cancellation. Hidden accounts are omitted.',
      inputSchema: {
        from: ymd.optional(),
        days: z.number().int().min(1).max(90).optional(),
      },
      annotations: READ,
    },
    async ({ from = todayLocal(), days = 30 }) => {
      if (parseDateWithFormat(from, 'YYYY-MM-DD') !== from)
        return error('Choose a valid calendar date as YYYY-MM-DD.');
      const { occurrences, ...forecast } = recurringForecast(await forecastItems(db), from, days);
      return result({
        ...forecast,
        totalOccurrences: occurrences.length,
        truncated: occurrences.length > 100,
        occurrences: occurrences.slice(0, 100).map(({ item, date }) => ({
          id: item.id,
          name: item.name,
          date,
          kind: item.kind,
          variable: item.isVariable,
          amount: amount(item.expectedAmount, item.currency),
          decision: item.decision,
        })),
      });
    },
  );

  server.registerTool(
    'list_recurring',
    {
      title: 'Recurring bills and subscriptions',
      description:
        'Recurring charges and income with frequency, expected amount, next due date and price history.',
      inputSchema: { status: z.enum(['active', 'paused', 'cancelled']).optional() },
      annotations: READ,
    },
    async ({ status }) => {
      const items = await selectAll(
        db,
        recurringTable,
        status ? 'status = ?' : '',
        status ? [status] : [],
      );
      return result({
        recurring: items.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind,
          frequency: r.frequency,
          expected: amount(r.expectedAmount, r.currency),
          nextDueDate: r.nextDueDate,
          status: r.status,
          decision: r.decision,
          priceHistory: r.priceHistory.map((p) => ({
            date: p.date,
            amount: amount(p.amount, r.currency),
          })),
        })),
      });
    },
  );

  server.registerTool(
    'search_receipts',
    {
      title: 'Search receipts',
      description:
        'Receipts by merchant or line-item text and date, with totals, line items and the matched transaction.',
      inputSchema: {
        query: z.string().max(100).optional(),
        from: ymd.optional(),
        to: ymd.optional(),
      },
      annotations: READ,
    },
    async (args) => {
      const receipts = await searchReceipts(db, args);
      return result({
        receipts: receipts.map((r) => ({
          id: r.id,
          merchant: r.merchant,
          date: r.date,
          total: r.total === null || !r.currency ? null : amount(r.total, r.currency),
          lineItems: r.lineItems.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            amount: r.currency ? amount(l.amount, r.currency) : l.amount,
          })),
          matchedTransactionId: r.matchedTransactionId,
          status: r.status,
        })),
      });
    },
  );

  /** The rest answers as the app's own Ask page does: short lines, added up by the same code. */
  const look = async (asked: Partial<Lookup> & Pick<Lookup, 'kind'>) => {
    const books = await openBooks(db, settings, todayLocal());
    const { label, found } = await lookUp(books, lookupSchema.parse(asked));
    return {
      content: [{ type: 'text' as const, text: `${label}\n${found}` }],
      structuredContent: { label, found },
    };
  };
  const during = { from: ymd.optional(), to: ymd.optional() };

  server.registerTool(
    'search_items',
    {
      title: 'Search single items bought',
      description:
        'Single items on receipts and in online orders, by shop or by words in the item, newest first.',
      inputSchema: { query: z.string().max(100).optional(), ...during },
      annotations: READ,
    },
    ({ query, from, to }) => look({ kind: 'receipts', text: query, from, to }),
  );

  server.registerTool(
    'investment_activity',
    {
      title: 'Trades, dividends and gains',
      description:
        'Buys, sells, dividends, interest and fees in a date range (this year when none is given), with the gains from sales, first bought is first sold. The query is a symbol or a name.',
      inputSchema: { query: z.string().max(100).optional(), ...during },
      annotations: READ,
    },
    ({ query, from, to }) => look({ kind: 'trades', text: query, from, to }),
  );

  server.registerTool(
    'shared_costs',
    {
      title: 'Costs shared with others',
      description:
        "Who owes what for costs shared with other people, such as roommates. With a person's name, every purchase and payment with them.",
      inputSchema: { person: z.string().max(100).optional() },
      annotations: READ,
    },
    ({ person }) => look({ kind: 'shared', text: person }),
  );

  server.registerTool(
    'savings_goals',
    {
      title: 'Savings goals',
      description: 'How far each goal is, and what it needs each month.',
      inputSchema: {},
      annotations: READ,
    },
    () => look({ kind: 'goals' }),
  );

  server.registerTool(
    'gift_cards',
    {
      title: 'Gift cards and passes',
      description:
        'What is left on gift cards and when cards, memberships and tickets run out. Their codes are never included.',
      inputSchema: {},
      annotations: READ,
    },
    () => look({ kind: 'cards' }),
  );

  server.registerTool(
    'cards_and_loans',
    {
      title: 'Credit cards and loans',
      description:
        'What is owed on each credit card and loan, its interest, when the next payment is due, the least it takes and whether it is paid.',
      inputSchema: {},
      annotations: READ,
    },
    () => look({ kind: 'debts' }),
  );

  // ---- Write tools: off by default, separate group --------------------------
  const writeAllowed = settings.mcpWriteToolsEnabled && props.scopes.includes('write');
  if (!writeAllowed) return server;

  server.registerTool(
    'categorize_transaction',
    {
      title: 'Set a transaction category',
      description:
        "Set the category of one transaction. Counts as the user's own edit and teaches the categorizer.",
      inputSchema: { transactionId: z.string(), categoryId: z.string() },
      annotations: WRITE,
    },
    async ({ transactionId, categoryId }) => {
      const category = await selectOne(db, categoriesTable, 'id = ?', [categoryId]);
      if (!category)
        return error('No such category. Use spending_summary or list categories first.');
      const t = await editTransaction(db, transactionId, { categoryId });
      return result({ transactionId: t.id, categoryId: t.categoryId });
    },
  );

  server.registerTool(
    'add_cash_transaction',
    {
      title: 'Add a cash transaction',
      description:
        'Record cash spending (negative amount in minor units, e.g. -1250 for 12.50) in the default cash account for that currency.',
      inputSchema: {
        idempotencyKey: cashRequestKey
          .optional()
          .describe('Choose a unique key per purchase and reuse it on retries.'),
        amount: z.number().int().describe('Minor units; negative for spending'),
        currency: z.string().length(3),
        name: z.string().max(200).optional(),
        categoryId: z.string().optional(),
        date: ymd.optional(),
      },
      annotations: WRITE,
    },
    async (args) => {
      if (args.amount === 0) return error('Amount cannot be zero.');
      const t = await addCashTransaction(db, {
        ...args,
        currency: args.currency.toUpperCase(),
      });
      return result({
        transactionId: t.id,
        accountId: t.accountId,
        amount: amount(t.amount, t.currency),
      });
    },
  );

  server.registerTool(
    'tag_transaction',
    {
      title: 'Tag a transaction',
      description: 'Add a tag (by id or name) to one transaction.',
      inputSchema: { transactionId: z.string(), tag: z.string() },
      annotations: WRITE,
    },
    async ({ transactionId, tag }) => {
      const tags = await selectAll(db, tagsTable);
      const found = tags.find((t) => t.id === tag || t.name.toLowerCase() === tag.toLowerCase());
      if (!found) return error(`No tag "${tag}". Tags: ${tags.map((t) => t.name).join(', ')}`);
      const t = await getTransaction(db, transactionId);
      if (!t) return error('Transaction not found.');
      const next = t.tagIds.includes(found.id) ? t.tagIds : [...t.tagIds, found.id];
      await editTransaction(db, transactionId, { tagIds: next });
      return result({ transactionId, tagIds: next });
    },
  );

  server.registerTool(
    'link_transfer',
    {
      title: 'Link two transactions as a transfer',
      description:
        "Link money out of one of the user's accounts with money into another, so the pair is left out of spending and income.",
      inputSchema: { transactionId: z.string(), otherTransactionId: z.string() },
      annotations: WRITE,
    },
    async ({ transactionId, otherTransactionId }) => {
      try {
        const link = await linkManually(db, transactionId, otherTransactionId);
        return result({ linkId: link.id, kind: link.kind, impliedRate: link.impliedRate });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not link.');
      }
    },
  );

  return server;
}
