import {
  classifyAccountType,
  orderNumber,
  passBalance,
  type Account,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type Order,
  type Pass,
} from '@manaclaude/shared';
import type { Lookups } from '../../data/selectors';
import { ACCOUNT_TYPE_LABEL } from '../accounts/accountTypes';
import { ASSET_CLASS } from '../networth/assetClass';
import { SHAPE_LABEL } from '../passes/codeKinds';
import { KIND_LABEL as PASS_KIND } from '../passes/passEdit';
import { KIND_LABEL as GOAL_KIND } from '../planning/goalEdit';
import { FREQUENCY_LABEL } from '../recurring/recurringEdit';
import { decimal, toCsv, type Cell } from './csv';
import { transactionsCsv } from './transactionsCsv';

/** What the backend keeps beside the dataset. */
export interface Extras {
  passes: readonly Pass[];
  orders: readonly Order[];
}

interface Table {
  file: string;
  /** One line for the README. */
  about: string;
  header: string[];
  rows: Cell[][];
}

const yes = (on: boolean) => (on ? 'yes' : '');

const words = (value: string) =>
  (value.charAt(0).toUpperCase() + value.slice(1)).replaceAll('_', ' ');

function tables(data: FinanceDataset, { passes, orders }: Extras, lookups: Lookups): Table[] {
  const accounts = lookups.accountsById;
  const accountName = (id: Id | null) => (id ? accounts.get(id)?.name : null);
  const category = (id: Id | null) => (id ? lookups.categoriesById.get(id)?.name : null);
  const groups = new Map(data.categoryGroups.map((g) => [g.id, g.name]));
  const securities = new Map(data.securities.map((s) => [s.id, s]));
  const holdings = new Map(data.holdings.map((h) => [h.id, h]));
  const transactions = new Map(data.transactions.map((t) => [t.id, t]));
  /** A debt counts down, so that a column of balances adds up to net worth. */
  const signed = (account: Account | undefined, balance: number) =>
    account && classifyAccountType(account.type) === 'liability' ? -balance : balance;

  return [
    {
      file: 'accounts.csv',
      about: 'every account with its balance now. A debt is negative.',
      header: [
        'Name',
        'Bank',
        'Kind',
        'Last digits',
        'Balance',
        'Currency',
        'As of',
        'Credit limit',
        'Interest a year (%)',
        'Counted in net worth',
        'Hidden',
      ],
      rows: data.accounts.map((a) => [
        a.name,
        a.institutionName,
        ACCOUNT_TYPE_LABEL[a.type],
        a.mask,
        decimal(signed(a, a.balance), a.currency),
        a.currency,
        a.balanceAsOf,
        a.creditLimit === null ? null : decimal(a.creditLimit, a.currency),
        a.interestRate,
        yes(a.includeInNetWorth),
        yes(a.hidden),
      ]),
    },
    {
      file: 'balances.csv',
      about: 'what each account held day by day. A debt is negative.',
      header: ['Date', 'Account', 'Balance', 'Currency'],
      rows: data.balanceHistory.map((b) => [
        b.date,
        accountName(b.accountId),
        decimal(signed(accounts.get(b.accountId), b.balance), b.currency),
        b.currency,
      ]),
    },
    {
      file: 'budgets.csv',
      about: 'the budget of each category, month by month.',
      header: ['Month', 'Category', 'Group', 'Amount', 'Currency', 'Kind', 'Rolls over'],
      rows: [...data.budgets]
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((b) => [
          b.month,
          category(b.categoryId),
          groups.get(lookups.categoriesById.get(b.categoryId)?.groupId ?? ''),
          decimal(b.amount, b.currency),
          b.currency,
          b.flexType ? words(b.flexType) : null,
          yes(b.rollover),
        ]),
    },
    {
      file: 'bills.csv',
      about: 'bills, subscriptions and regular pay.',
      header: [
        'Name',
        'Kind',
        'How often',
        'Amount',
        'Currency',
        'Amount changes',
        'Last',
        'Next',
        'Category',
        'Account',
        'Status',
        'Decision',
      ],
      rows: data.recurring.map((r) => [
        r.name,
        words(r.kind),
        FREQUENCY_LABEL[r.frequency],
        decimal(r.expectedAmount, r.currency),
        r.currency,
        yes(r.isVariable),
        r.lastDate,
        r.nextDueDate,
        category(r.categoryId),
        accountName(r.accountId),
        words(r.status),
        r.decision ? words(r.decision) : null,
      ]),
    },
    {
      file: 'goals.csv',
      about: 'your goals.',
      header: ['Name', 'Kind', 'Target', 'Currency', 'By', 'Accounts', 'Saved, set by hand'],
      rows: data.goals.map((g) => [
        g.name,
        GOAL_KIND[g.kind],
        decimal(g.targetAmount, g.currency),
        g.currency,
        g.targetDate,
        g.accountIds.map(accountName).filter(Boolean).join('; '),
        g.manualProgress === null ? null : decimal(g.manualProgress, g.currency),
      ]),
    },
    {
      file: 'holdings.csv',
      about: 'what you hold now, account by account.',
      header: [
        'Account',
        'Symbol',
        'Name',
        'Kind',
        'Units',
        'Price',
        'Value',
        'Cost',
        'Currency',
        'Price as of',
      ],
      rows: data.holdings.map((h) => {
        const s = securities.get(h.securityId);
        return [
          accountName(h.accountId),
          s?.symbol,
          s?.name,
          s ? ASSET_CLASS[s.assetClass].label : null,
          h.quantity,
          h.price,
          decimal(h.marketValue, h.currency),
          h.costBasis === null ? null : decimal(h.costBasis, h.currency),
          h.currency,
          h.priceAsOf,
        ];
      }),
    },
    {
      file: 'lots.csv',
      about: 'the purchases still held, for taxes.',
      header: ['Account', 'Symbol', 'Bought', 'Units', 'Cost', 'Currency'],
      rows: data.taxLots.map((l) => {
        const h = holdings.get(l.holdingId);
        return [
          accountName(h?.accountId ?? null),
          securities.get(h?.securityId ?? '')?.symbol,
          l.acquiredOn,
          l.quantity,
          decimal(l.costBasis, l.currency),
          l.currency,
        ];
      }),
    },
    {
      file: 'trades.csv',
      about: 'trades, dividends and what else happened in the brokerages.',
      header: [
        'Date',
        'Kind',
        'Symbol',
        'Name',
        'Units',
        'Price',
        'Amount',
        'Fees',
        'Currency',
        'Account',
      ],
      rows: data.activities.map((a) => {
        const s = a.securityId ? securities.get(a.securityId) : undefined;
        return [
          a.date,
          words(a.type),
          s?.symbol,
          s?.name,
          a.quantity,
          a.price,
          decimal(a.amount, a.currency),
          decimal(a.fees, a.currency),
          a.currency,
          accountName(a.accountId),
        ];
      }),
    },
    {
      file: 'receipt-items.csv',
      about: 'what was read from your receipts, line by line.',
      header: ['Date', 'Shop', 'Item', 'Quantity', 'Amount', 'Currency', 'Category', 'Transaction'],
      rows: data.receipts.flatMap((r) => {
        const t = r.matchedTransactionId ? transactions.get(r.matchedTransactionId) : undefined;
        const currency = r.currency ?? t?.currency;
        if (!currency) return [];
        return r.lineItems.map((i): Cell[] => [
          r.date,
          r.merchant,
          i.description,
          i.quantity,
          decimal(i.amount, currency),
          currency,
          category(i.categoryId),
          t ? `${t.date} ${t.name}` : null,
        ]);
      }),
    },
    {
      file: 'order-items.csv',
      about: 'what you ordered online, item by item.',
      header: ['Date', 'Shop', 'Order', 'Item', 'Quantity', 'Amount', 'Currency', 'Transaction'],
      rows: orders.flatMap((o) => {
        const t = o.matchedTransactionId ? transactions.get(o.matchedTransactionId) : undefined;
        return o.items.map((i): Cell[] => [
          o.orderedOn,
          words(o.source),
          orderNumber(o.externalOrderId),
          i.title,
          i.quantity,
          decimal(i.amount, o.currency),
          o.currency,
          t ? `${t.date} ${t.name}` : null,
        ]);
      }),
    },
    {
      file: 'gift-cards.csv',
      about:
        'gift cards and passes, with their codes. Whoever has the code of a gift card can spend it.',
      header: [
        'Name',
        'Kind',
        'Shop',
        'Left',
        'Currency',
        'Runs out',
        'Code',
        'Barcode',
        'Notes',
        'Put away',
      ],
      rows: passes.map((p) => {
        const left = passBalance(p);
        return [
          p.name,
          PASS_KIND[p.kind],
          p.merchant,
          left === null || !p.currency ? null : decimal(left, p.currency),
          p.currency,
          p.expiresOn,
          p.code,
          p.code === null ? null : SHAPE_LABEL[p.codeKind ?? p.codeFormat],
          p.notes,
          yes(p.archived),
        ];
      }),
    },
  ];
}

/**
 * Everything the app knows, as files by name: a spreadsheet for each kind of
 * thing, all of it in one file for other programs, and a page that says what
 * is what. A kind there is nothing of has no file.
 */
export function allDataFiles(
  data: FinanceDataset,
  extras: Extras,
  lookups: Lookups,
  currency: CurrencyCode,
  made: { at: Date; sample: boolean; missing: readonly string[] },
): Record<string, string> {
  const filled = tables(data, extras, lookups).filter((t) => t.rows.length > 0);
  const count = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'row' : 'rows'}`;
  const spreadsheets = [
    {
      file: 'transactions.csv',
      about: 'every transaction, newest first. Money that left an account is negative.',
      rows: data.transactions.filter((t) => !t.isSplitParent).length,
    },
    ...filled.map((t) => ({ file: t.file, about: t.about, rows: t.rows.length })),
  ];
  const readme = [
    `Passbook, everything as of ${made.at.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' })}`,
    ...(made.sample ? ['This is the made-up sample data, none of it is real.'] : []),
    ...(made.missing.length > 0
      ? [`Missing, because the backend couldn't be reached: ${made.missing.join(' and ')}.`]
      : []),
    '',
    'The files ending in .csv open in Excel, Google Sheets and Numbers:',
    '',
    ...spreadsheets.map((s) => `${s.file} (${count(s.rows)}): ${s.about}`),
    '',
    'everything.json has all of it and more in one file, for another program.',
    'In it, amounts are whole cents or paise: 1234 USD is $12.34.',
    '',
    'Not in here: the logins and keys of your banks, the PINs of gift cards, photos of receipts, and the files you imported.',
    '',
  ].join('\r\n');
  return {
    'README.txt': readme,
    'transactions.csv': transactionsCsv(data.transactions, data, lookups, currency),
    ...Object.fromEntries(filled.map((t) => [t.file, toCsv(t.header, t.rows)])),
    'everything.json': JSON.stringify(
      {
        app: 'Passbook',
        format: 1,
        madeAt: made.at.toISOString(),
        sample: made.sample,
        ...data,
        giftCards: extras.passes,
        orders: extras.orders,
      },
      null,
      1,
    ),
  };
}
