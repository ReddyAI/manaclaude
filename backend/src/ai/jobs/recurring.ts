import {
  addDays,
  daysBetween,
  formatMoney,
  priceIncrease,
  type AiJobResponse,
  type RecurringFrequency,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import type { Env } from '../../env';
import { batchInChunks, insertStatement, selectAll } from '../../db/table';
import { recurringTable, transactionsTable } from '../../db/tables';
import { bulkByIdsSpecs, toStatement } from '../../db/bulk';
import { newId, nowIso } from '../../util/ids';
import { scheduledDate } from '../../services/recurring-forecast';
import { cleanMerchantName, merchantKey } from '../merchant';

const FREQUENCIES: { frequency: RecurringFrequency; days: number; tolerance: number }[] = [
  { frequency: 'weekly', days: 7, tolerance: 1 },
  { frequency: 'biweekly', days: 14, tolerance: 2 },
  { frequency: 'monthly', days: 30.4, tolerance: 4 },
  { frequency: 'quarterly', days: 91, tolerance: 7 },
  { frequency: 'semiannual', days: 182, tolerance: 10 },
  { frequency: 'annual', days: 365, tolerance: 12 },
];

/** Price changes of at least this much raise an alert. */
export const PRICE_CHANGE_THRESHOLD = 0.01;

export interface RecurringCandidate {
  key: string;
  name: string;
  frequency: RecurringFrequency;
  history: Transaction[];
  isVariable: boolean;
  confidence: number;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Every word of `inner` is a word of `outer` (both already normalized). */
export function wordsWithin(inner: string, outer: string): boolean {
  const words = inner.split(' ').filter(Boolean);
  if (words.length === 0) return false;
  const have = new Set(outer.split(' ').filter(Boolean));
  return words.every((w) => have.has(w));
}

/**
 * Use the same evidence in the paged nightly scan and the on-demand job. A
 * split bill counts as the one charge the bank made: its parts would look like
 * several payments on a day, and a rent shared with others like a new price.
 */
export function usableForRecurring(t: Transaction): boolean {
  return (
    t.kind === 'regular' &&
    !t.excluded &&
    !t.splitParentId &&
    !t.transferLinkId &&
    !t.pending &&
    t.amount !== 0
  );
}

/**
 * A new fixed price can fall outside the usual 25% band. Require at least
 * three consecutive equal charges at the old price. For a jump over 50%,
 * wait for a second identical payment before treating it as a new rate.
 * A single exceptional purchase should not become the new monthly bill.
 */
function fixedPrices(amounts: number[]): boolean {
  let start = 0;
  for (let i = 1; i < amounts.length; i++) {
    const previous = amounts[i - 1]!;
    const current = amounts[i]!;
    if (current === previous) continue;
    if (i - start < 3) return false;
    if (Math.abs(current - previous) > previous / 2 && amounts[i + 1] !== current) return false;
    start = i;
  }
  return true;
}

/** At least three payments from the same account, merchant and direction at a steady interval. */
export function detectRecurringSeries(txns: readonly Transaction[]): RecurringCandidate[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of txns) {
    if (!usableForRecurring(t)) continue;
    const key = JSON.stringify([
      t.accountId,
      t.currency,
      merchantKey(t.rawName),
      Math.sign(t.amount),
    ]);
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }
  const out: RecurringCandidate[] = [];
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const gaps = sorted.slice(1).map((t, i) => daysBetween(sorted[i]!.date, t.date));
    const gap = median(gaps);
    const freq = FREQUENCIES.find((f) => Math.abs(gap - f.days) <= f.tolerance);
    if (!freq) continue;
    const steady =
      gaps.filter((g) => Math.abs(g - freq.days) <= freq.tolerance * 2).length / gaps.length;
    if (steady < 0.75) continue;
    const amounts = sorted.map((t) => Math.abs(t.amount));
    const mid = median(amounts);
    const fixed = sorted[0]!.amount < 0 && fixedPrices(amounts);
    if (!fixed && !amounts.every((a) => Math.abs(a - mid) / mid <= 0.25)) continue;
    const isVariable = !fixed && amounts.some((a) => Math.abs(a - mid) / mid > 0.05);
    out.push({
      key,
      name: cleanMerchantName(sorted[sorted.length - 1]!.rawName),
      frequency: freq.frequency,
      history: sorted,
      isVariable,
      confidence: Math.min(
        0.99,
        0.5 + sorted.length * 0.08 + steady * 0.2 - (isVariable ? 0.1 : 0),
      ),
    });
  }
  return out;
}

/**
 * Recurring detection with price-change alerts. New series are saved with
 * detectedBy "rule" (heuristics, no AI needed); existing series get their
 * price history updated. Active fixed amounts can raise a price_increase
 * alert, including when a large change needs a second payment to confirm.
 */
export async function runRecurringDetection(
  env: Env,
  scope?: {
    transactions: Transaction[];
    existing: RecurringItem[];
    touched?: (item: RecurringItem) => void;
    save: (statements: D1PreparedStatement[]) => Promise<void>;
  },
  today = new Date().toISOString().slice(0, 10),
): Promise<AiJobResponse> {
  const db = env.DB;
  const since = addDays(today, -800);
  const [txns, existing] = scope
    ? [scope.transactions, scope.existing]
    : await Promise.all([
        selectAll(db, transactionsTable, 'date BETWEEN ? AND ?', [since, today]),
        selectAll(db, recurringTable),
      ]);
  const series = detectRecurringSeries(txns);
  const now = nowIso();
  const statements: D1PreparedStatement[] = [];
  let changed = 0;
  // Hand-made items already matched to a series in this run.
  const claimed = new Set<string>();
  for (const s of series) {
    const last = s.history[s.history.length - 1]!;
    const sameDirection = (r: RecurringItem) =>
      r.accountId === last.accountId &&
      r.currency === last.currency &&
      Math.sign(r.expectedAmount) === Math.sign(last.amount);
    const current =
      existing.find((r) => sameDirection(r) && merchantKey(r.name) === merchantKey(s.name)) ??
      // A bill or subscription added by hand is named by a person ("Streamflix"),
      // the bank's rows by the merchant ("STREAMFLIX.COM 866-555"): it matches when
      // every word of its name is in the merchant's, in the same account and direction.
      existing.find(
        (r) =>
          r.detectedBy === 'user' &&
          !claimed.has(r.id) &&
          sameDirection(r) &&
          wordsWithin(merchantKey(r.name), merchantKey(s.name)),
      );
    if (current?.detectedBy === 'user') claimed.add(current.id);
    const item: RecurringItem = {
      id: current?.id ?? newId('rec'),
      name: current?.name ?? s.name,
      merchantId: last.merchantId,
      categoryId: current?.categoryId ?? last.categoryId,
      accountId: last.accountId,
      kind:
        current?.kind ??
        (last.amount > 0
          ? 'income'
          : /subscri|netflix|spotify|prime|icloud|youtube|hulu|disney/i.test(s.name)
            ? 'subscription'
            : 'bill'),
      frequency: s.frequency,
      expectedAmount: last.amount,
      currency: last.currency,
      isVariable: current?.detectedBy === 'user' ? current.isVariable : s.isVariable,
      lastDate: last.date,
      nextDueDate: scheduledDate(last.date, s.frequency, 1, s.history),
      status: current?.status ?? 'active',
      decision: current?.decision ?? null,
      priceHistory: s.history.map((t) => ({ date: t.date, amount: t.amount })),
      detectedBy: current?.detectedBy ?? 'rule',
      aiConfidence: Math.round(s.confidence * 100) / 100,
    };
    scope?.touched?.(item);
    if (!current || JSON.stringify(current) !== JSON.stringify(item)) {
      statements.push(insertStatement(db, recurringTable, item, 'upsert'));
      changed += 1;
    }
    statements.push(
      ...bulkByIdsSpecs(
        'UPDATE transactions SET recurring_id = ? WHERE id IN (SELECT value FROM json_each(?)) AND recurring_id IS NULL',
        s.history.map((t) => t.id),
        [item.id],
      ).map((s) => toStatement(db, s)),
    );
    const increase = priceIncrease(item);
    if (item.status === 'active' && increase && increase.pct >= PRICE_CHANGE_THRESHOLD) {
      // Do not surface an old increase just because older history was imported.
      const confirmed = increase.pct > 0.5 && increase.since === s.history.at(-2)!.date;
      if (increase.since !== last.date && !confirmed) continue;
      // A repeated new price still refers to the first payment at that price.
      // The unique (type, transaction_id) index also protects dismissed alerts.
      const first = s.history.find((t) => t.date === increase.since && t.amount === last.amount)!;
      const display = (n: number) => formatMoney(n, last.currency, { code: true });
      const before = display(increase.from).replace(/ [A-Z]{3}$/, '');
      const message = `${item.name} went up from ${before} to ${display(increase.to)}. At this rate that costs ${display(increase.yearlyImpact)} more per year.`;
      statements.push(
        db
          .prepare(
            'INSERT OR IGNORE INTO alerts (id, type, transaction_id, recurring_id, message, amount, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(
            newId('alr'),
            'price_increase',
            first.id,
            item.id,
            message,
            increase.to - increase.from,
            last.currency,
            now,
          ),
      );
    }
  }
  await (scope?.save ?? ((statements) => batchInChunks(db, statements)))(statements);
  return { job: 'recurring', changed, usedAi: false, note: null };
}
