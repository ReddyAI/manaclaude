import {
  convertAmount,
  countsUnder,
  moneyBackLine,
  reportTreatment,
  UNCATEGORIZED,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type LocalDate,
  type MinorUnits,
  type Transaction,
  type TreatmentContext,
} from '@manaclaude/shared';

/** A transaction that counts in a report, on the side it counts on. */
export interface Counted {
  txn: Transaction;
  side: 'income' | 'spending';
  /**
   * In the report's currency, with that day's rate. A purchase at what it cost
   * after what came back for it. Below 0 only for a refund that is tied to none.
   */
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
  const back = new Map<Id, MinorUnits>();
  for (const txn of data.transactions) {
    const at = countsUnder(txn, ctx);
    if (at.date < options.from || at.date > options.to) continue;
    const { kind } = reportTreatment(txn, ctx);
    if (kind === 'excluded') continue;
    const converted = convertAmount(at.amount, txn.currency, options.currency, data.fxRates, {
      mode: 'on',
      date: at.date,
    });
    if (converted === null) continue;
    const line = moneyBackLine(txn, ctx);
    if (line) back.set(line.id, (back.get(line.id) ?? 0) + converted);
    else out.push({ txn, side: kind, amount: kind === 'spending' ? -converted : converted });
  }
  if (back.size > 0) for (const c of out) c.amount -= back.get(c.txn.id) ?? 0;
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
