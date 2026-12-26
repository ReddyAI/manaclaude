import type { CurrencyCode, Id, LocalDate, MinorUnits } from '../model/common';
import type { FxRate } from '../model/fx';
import type { Transaction } from '../model/transaction';
import { convertAmount } from '../fx/convert';
import { countsUnder, moneyBackByLine, reportTreatment, type TreatmentContext } from './treatment';

export const UNCATEGORIZED = 'uncategorized';

export interface SpendingSummary {
  currency: CurrencyCode;
  /** Total spending (purchases minus refunds). Can be negative. */
  spending: MinorUnits;
  income: MinorUnits;
  /** income - spending */
  net: MinorUnits;
  /** Spending per category id ("uncategorized" for none). Refunds can make a value negative. */
  byCategory: Record<Id, MinorUnits>;
  /** Transactions that counted. */
  counted: number;
  /** Transactions skipped because no FX rate was available. */
  missingRate: number;
}

export interface SummaryOptions {
  from: LocalDate;
  to: LocalDate;
  /** Report currency. Amounts are converted with the rate of the day they count on. */
  currency: CurrencyCode;
  rates: readonly FxRate[];
  /** Only these accounts (default: all). */
  accountIds?: ReadonlySet<Id>;
}

/**
 * Spending and income for a date range, by category, in one currency.
 * Uses reportTreatment so transfers, card payments, contributions and split
 * parents are never double counted, and countsUnder so that money back lowers
 * its purchase. `transactions` therefore needs money back that came later than
 * `to` as well.
 */
export function summarizeSpending(
  transactions: readonly Transaction[],
  ctx: TreatmentContext,
  options: SummaryOptions,
): SpendingSummary {
  const byCategory: Record<Id, MinorUnits> = {};
  let spending = 0;
  let income = 0;
  let counted = 0;
  let missingRate = 0;

  for (const txn of transactions) {
    const at = countsUnder(txn, ctx);
    if (at.date < options.from || at.date > options.to) continue;
    if (options.accountIds && !options.accountIds.has(txn.accountId)) continue;
    const t = reportTreatment(txn, ctx);
    if (t.kind === 'excluded') continue;
    const converted = convertAmount(at.amount, txn.currency, options.currency, options.rates, {
      mode: 'on',
      date: at.date,
    });
    if (converted === null) {
      missingRate += 1;
      continue;
    }
    counted += 1;
    if (t.kind === 'spending') {
      const key = at.categoryId ?? UNCATEGORIZED;
      byCategory[key] = (byCategory[key] ?? 0) - converted;
      spending -= converted;
    } else {
      income += converted;
    }
  }

  if (ctx.policies.categoryFloor === 'zero') {
    spending = 0;
    for (const [key, value] of Object.entries(byCategory)) {
      const floored = Math.max(0, value);
      byCategory[key] = floored;
      spending += floored;
    }
  }

  return {
    currency: options.currency,
    spending,
    income,
    net: income - spending,
    byCategory,
    counted,
    missingRate,
  };
}

/**
 * Cumulative spending per day of a range, for the "this month vs last month"
 * chart. Index 0 is `from`.
 */
export function cumulativeDailySpending(
  transactions: readonly Transaction[],
  ctx: TreatmentContext,
  options: SummaryOptions & { days: number },
): MinorUnits[] {
  const perDay = new Array<number>(options.days).fill(0);
  const fromTime = Date.parse(`${options.from}T00:00:00Z`);
  for (const txn of transactions) {
    const at = countsUnder(txn, ctx);
    if (at.date < options.from || at.date > options.to) continue;
    if (options.accountIds && !options.accountIds.has(txn.accountId)) continue;
    const t = reportTreatment(txn, ctx);
    if (t.kind !== 'spending') continue;
    const converted = convertAmount(at.amount, txn.currency, options.currency, options.rates, {
      mode: 'on',
      date: at.date,
    });
    if (converted === null) continue;
    const idx = Math.round((Date.parse(`${at.date}T00:00:00Z`) - fromTime) / 86_400_000);
    if (idx >= 0 && idx < options.days) perDay[idx] = (perDay[idx] ?? 0) - converted;
  }
  let running = 0;
  return perDay.map((v) => (running += v));
}

/** The purchases of a time that cost the most, after what came back for them. */
export function biggestPurchases(
  transactions: readonly Transaction[],
  ctx: TreatmentContext,
  options: SummaryOptions,
  most = 3,
): { txn: Transaction; amount: MinorUnits }[] {
  const back = moneyBackByLine(transactions, ctx);
  const found: { txn: Transaction; amount: MinorUnits }[] = [];
  for (const txn of transactions) {
    if (txn.amount >= 0 || txn.date < options.from || txn.date > options.to) continue;
    if (options.accountIds && !options.accountIds.has(txn.accountId)) continue;
    if (reportTreatment(txn, ctx).kind !== 'spending') continue;
    const cost = countsUnder(txn, ctx).amount + (back.get(txn.id) ?? 0);
    const converted = convertAmount(cost, txn.currency, options.currency, options.rates, {
      mode: 'on',
      date: txn.date,
    });
    if (converted !== null && converted < 0) found.push({ txn, amount: -converted });
  }
  return found
    .sort((a, b) => b.amount - a.amount || a.txn.id.localeCompare(b.txn.id))
    .slice(0, most);
}
