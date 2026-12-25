import {
  addDays,
  billFromCharges,
  canBeCharge,
  daysBetween,
  fitsPrice,
  formatMoney,
  goesThatWay,
  isTiedByHand,
  matchCovers,
  matchesAfter,
  priceIncrease,
  scheduledDate,
  stillHeld,
  wordsWithin,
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

/**
 * Use the same evidence in the paged nightly scan and the on-demand job. A
 * split bill counts as the one charge the bank made: its parts would look like
 * several payments on a day, and a rent shared with others like a new price.
 * One you took off a bill yourself is evidence for nothing.
 */
export function usableForRecurring(t: Transaction): boolean {
  return canBeCharge(t) && !t.pending && !(t.recurringId === null && isTiedByHand(t));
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
export function detectRecurringSeries(
  txns: readonly Transaction[],
  nameOf: (rawName: string) => string = merchantKey,
): RecurringCandidate[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of txns) {
    if (!usableForRecurring(t)) continue;
    const key = JSON.stringify([t.accountId, t.currency, nameOf(t.rawName), Math.sign(t.amount)]);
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

/** Charges with one name in one account, in one direction. */
interface NamedGroup {
  key: string;
  accountId: string;
  /** merchantKey of the bank's text. */
  name: string;
  list: Transaction[];
}

/** Same key as detectRecurringSeries gives its candidates. */
function groupsOf(txns: readonly Transaction[], nameOf: (rawName: string) => string): NamedGroup[] {
  const groups = new Map<string, NamedGroup>();
  for (const t of txns) {
    const name = nameOf(t.rawName);
    const key = JSON.stringify([t.accountId, t.currency, name, Math.sign(t.amount)]);
    const group = groups.get(key);
    if (group) group.list.push(t);
    else groups.set(key, { key, accountId: t.accountId, name, list: [t] });
  }
  return [...groups.values()];
}

/**
 * Recurring detection with price-change alerts. New series are saved with
 * detectedBy "rule" (heuristics, no AI needed); existing series get their
 * price history updated. Active fixed amounts can raise a price_increase
 * alert, including when a large change needs a second payment to confirm.
 *
 * What you did by hand goes first. A charge you tied to a bill is that bill's,
 * a name you tied brings its charges along from any account, and a field you
 * set stays (see RecurringHandEdit). A bill you added yourself follows its
 * charges from the first one, without waiting for a series.
 */
export async function runRecurringDetection(
  env: Env,
  scope?: {
    transactions: Transaction[];
    existing: RecurringItem[];
    /** Charges tied to those items already, from other accounts and names too. */
    tied?: Transaction[];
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
  const now = nowIso();
  const statements: D1PreparedStatement[] = [];
  let changed = 0;

  // Cleaning a name takes a dozen patterns, and the same names come back all the time.
  const names = new Map<string, string>();
  const nameOf = (raw: string) => {
    let name = names.get(raw);
    if (name === undefined) names.set(raw, (name = merchantKey(raw)));
    return name;
  };
  const byId = new Map(existing.map((r) => [r.id, r]));
  const isOwnName = (r: RecurringItem, accountId: string, name: string) =>
    r.accountId === accountId && nameOf(r.name) === name;
  // A bill or subscription added by hand is named by a person ("Streamflix"),
  // the bank's rows by the merchant ("STREAMFLIX.COM 866-555"): it matches when
  // every word of its name is in the merchant's, in the same account and direction.
  const isHandName = (r: RecurringItem, accountId: string, name: string) =>
    r.detectedBy === 'user' && r.accountId === accountId && wordsWithin(nameOf(r.name), name);
  const hasMatch = (r: RecurringItem, name: string) =>
    r.matches?.some((m) => m.about === undefined && m.name === name) ?? false;

  // Charges tied to a bill by hand, or by a rule for one price ("Apple, about
  // $2.99"), are no evidence for another bill of that name.
  const priced = existing.filter((r) => r.matches?.some((m) => m.about !== undefined));
  const claimed = new Map<string, Transaction[]>();
  const evidence = txns.filter((t) => {
    if (!usableForRecurring(t)) return false;
    const byHand = isTiedByHand(t);
    if (!byHand && priced.length === 0) return true;
    const name = nameOf(t.rawName);
    const owner = byHand
      ? byId.get(t.recurringId!)
      : priced.find(
          (r) =>
            goesThatWay(r, t) &&
            r.matches!.some((m) => m.about !== undefined && matchCovers(m, name, t.amount)),
        );
    if (!owner) return true;
    claimed.set(owner.id, [...(claimed.get(owner.id) ?? []), t]);
    return (
      isOwnName(owner, t.accountId, name) ||
      isHandName(owner, t.accountId, name) ||
      hasMatch(owner, name)
    );
  });

  /** Bills after this run, by id. */
  const updated = new Map<string, RecurringItem>();
  const save = (item: RecurringItem) => {
    const before = byId.get(item.id);
    updated.set(item.id, item);
    scope?.touched?.(item);
    if (before && JSON.stringify(before) === JSON.stringify(item)) return;
    statements.push(insertStatement(db, recurringTable, item, 'upsert'));
    changed += 1;
  };
  const tie = (id: string, charges: readonly Transaction[]) =>
    statements.push(
      ...bulkByIdsSpecs(
        'UPDATE transactions SET recurring_id = ? WHERE id IN (SELECT value FROM json_each(?)) AND recurring_id IS NULL',
        charges.map((t) => t.id),
        [id],
      ).map((spec) => toStatement(db, spec)),
    );
  /** `history` is oldest first. */
  const priceAlert = (item: RecurringItem, history: readonly Transaction[]) => {
    const last = history.at(-1)!;
    const increase = priceIncrease(item);
    if (item.status !== 'active' || !increase || increase.pct < PRICE_CHANGE_THRESHOLD) return;
    // Do not surface an old increase just because older history was imported.
    const confirmed = increase.pct > 0.5 && increase.since === history.at(-2)?.date;
    if (increase.since !== last.date && !confirmed) return;
    // A repeated new price still refers to the first payment at that price.
    // The unique (type, transaction_id) index also protects dismissed alerts.
    const first = history.find((t) => t.date === increase.since && t.amount === last.amount);
    if (!first) return;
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
  };

  /** What a bill was charged with before this run. */
  const chargesOf = (id: string) =>
    (scope?.tied ?? txns).filter((t) => t.recurringId === id && canBeCharge(t));

  const series = detectRecurringSeries(evidence, nameOf);
  // Names whose charges make up a series, and hand-made items matched to one in this run.
  const inSeries = new Set(series.map((s) => s.key));
  const taken = new Set<string>();
  for (const s of series) {
    const last = s.history[s.history.length - 1]!;
    const name = nameOf(last.rawName);
    const current =
      existing.find((r) => goesThatWay(r, last) && isOwnName(r, last.accountId, name)) ??
      existing.find((r) => goesThatWay(r, last) && hasMatch(r, name)) ??
      existing.find(
        (r) => !taken.has(r.id) && goesThatWay(r, last) && isHandName(r, last.accountId, name),
      );
    if (current?.detectedBy === 'user') taken.add(current.id);
    // The bill has moved on to another card or name since this series ended.
    if (current?.matches?.length && current.lastDate !== null && current.lastDate > last.date) {
      tie(current.id, s.history);
      updated.set(current.id, updated.get(current.id) ?? current);
      continue;
    }
    const held = (field: Parameters<typeof stillHeld>[1]) =>
      current !== undefined && stillHeld(current, field, last.date);
    const frequency = held('frequency') ? current!.frequency : s.frequency;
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
      frequency,
      expectedAmount: held('expectedAmount') ? current!.expectedAmount : last.amount,
      currency: last.currency,
      isVariable:
        current?.detectedBy === 'user' || held('isVariable') ? current!.isVariable : s.isVariable,
      lastDate: last.date,
      nextDueDate: held('nextDueDate')
        ? current!.nextDueDate
        : scheduledDate(last.date, frequency, 1, s.history),
      status: current?.status ?? 'active',
      decision: current?.decision ?? null,
      priceHistory: [
        // What it cost under another name or on another card before this series began.
        ...(current?.matches?.length
          ? current.priceHistory.filter((p) => p.date < s.history[0]!.date)
          : []),
        ...s.history.map((t) => ({ date: t.date, amount: t.amount })),
      ],
      detectedBy: current?.detectedBy ?? 'rule',
      aiConfidence: Math.round(s.confidence * 100) / 100,
      edits: (current?.edits ?? []).filter((e) => stillHeld(current!, e.field, last.date)),
      matches: (current && matchesAfter(current, last, chargesOf(current.id))) ?? [],
    };
    save(item);
    tie(item.id, s.history);
    priceAlert(item, s.history);
  }

  // Bills with charges that make no series: tied by hand, by a name you tied, or
  // the first ones of a bill you added yourself.
  const others = groupsOf(evidence, nameOf).filter((g) => !inSeries.has(g.key));
  for (const before of existing) {
    const item = updated.get(before.id) ?? before;
    const found = others.flatMap((g) =>
      hasMatch(item, g.name)
        ? g.list.filter((t) => goesThatWay(item, t))
        : !updated.has(before.id) && isHandName(item, g.accountId, g.name)
          ? g.list.filter((t) => goesThatWay(item, t) && fitsPrice(item, t.amount))
          : [],
    );
    const fresh = [...(claimed.get(item.id) ?? []), ...found];
    if (fresh.length === 0) continue;
    tie(item.id, fresh);
    const newest = fresh.reduce((day, t) => (t.date > day ? t.date : day), '');
    if (item.lastDate !== null && newest <= item.lastDate) continue;
    const all = [...new Map([...chargesOf(item.id), ...fresh].map((t) => [t.id, t])).values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    );
    const next = billFromCharges(item, all);
    save({ ...next, merchantId: all.at(-1)!.merchantId ?? item.merchantId });
    priceAlert(next, all);
  }

  await (scope?.save ?? ((list) => batchInChunks(db, list)))(statements);
  return { job: 'recurring', changed, usedAi: false, note: null };
}
