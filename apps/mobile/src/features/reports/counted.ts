import {
  convertAmount,
  reportTreatment,
  UNCATEGORIZED,
  type CurrencyCode,
  type FinanceDataset,
  type LocalDate,
  type MinorUnits,
  type Transaction,
  type TreatmentContext,
} from '@manaclaude/shared';

/** A transaction that counts in a report, on the side it counts on. */
export interface Counted {
  txn: Transaction;
  side: 'income' | 'spending';
  /** In the report's currency, with that day's rate. Below 0 only for a refund. */
  amount: MinorUnits;
}

/**
 * The transactions behind summarizeSpending's totals, with the same rules, so
 * that whatever they are sorted into adds up to the same number.
 */
export function countedTransactions(
  data: Pick<FinanceDataset, 'transactions' | 'fxRates'>,
  ctx: TreatmentContext,
  options: { from: LocalDate; to: LocalDate; currency: CurrencyCode },
): Counted[] {
  const out: Counted[] = [];
  for (const txn of data.transactions) {
    if (txn.date < options.from || txn.date > options.to) continue;
    const { kind } = reportTreatment(txn, ctx);
    if (kind === 'excluded') continue;
    const converted = convertAmount(txn.amount, txn.currency, options.currency, data.fxRates, {
      mode: 'on',
      date: txn.date,
    });
    if (converted === null) continue;
    out.push({ txn, side: kind, amount: kind === 'spending' ? -converted : converted });
  }
  if (ctx.policies.categoryFloor !== 'zero') return out;
  // A category whose refunds outweigh its purchases counts as nothing then.
  const byCategory = new Map<string, number>();
  const keyOf = (c: Counted) => c.txn.categoryId ?? UNCATEGORIZED;
  for (const c of out)
    if (c.side === 'spending') byCategory.set(keyOf(c), (byCategory.get(keyOf(c)) ?? 0) + c.amount);
  return out.filter((c) => c.side === 'income' || (byCategory.get(keyOf(c)) ?? 0) > 0);
}

/** The month of the oldest transaction, or null without any: how far back a comparison can go. */
export function firstMonth(transactions: readonly Pick<Transaction, 'date'>[]): string | null {
  let oldest: string | null = null;
  for (const t of transactions) if (oldest === null || t.date < oldest) oldest = t.date;
  return oldest?.slice(0, 7) ?? null;
}
