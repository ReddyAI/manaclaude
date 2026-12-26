import {
  addDays,
  daysBetween,
  EXPECTED_DAYS,
  formatMoney,
  formatShortDate,
  normalizeDescription,
  type AiJobResponse,
  type Transaction,
} from '@manaclaude/shared';
import type { Env } from '../../env';
import { batchInChunks, selectAll } from '../../db/table';
import { transactionsTable } from '../../db/tables';
import { newId, nowIso } from '../../util/ids';
import { merchantKey } from '../merchant';

export interface AlertProposal {
  type: 'duplicate' | 'unusual';
  transaction: Transaction;
  message: string;
}

/**
 * Possible duplicates (same account, amount and description within a day,
 * neither with a provider id that tells them apart) and unusual charges (more
 * than 3x the merchant's usual amount with at least three earlier charges).
 * Duplicates are never merged automatically: two identical coffees can be real.
 */
export function findAlerts(
  recent: readonly Transaction[],
  history: readonly Transaction[],
): AlertProposal[] {
  const out: AlertProposal[] = [];
  // The charge as the bank made it. Two people's equal parts of one purchase are no duplicate.
  const usable = (t: Transaction) =>
    !t.splitParentId && !t.transferLinkId && t.amount < 0 && !t.excluded;
  const sorted = recent
    .filter(usable)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i]!;
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j]!;
      if (daysBetween(a.date, b.date) > 1) break;
      if (a.accountId !== b.accountId || a.amount !== b.amount) continue;
      if (normalizeDescription(a.rawName) !== normalizeDescription(b.rawName)) continue;
      if (
        a.externalId &&
        b.externalId &&
        a.source === 'connector' &&
        b.source === 'connector' &&
        a.pendingExternalId !== b.externalId &&
        b.pendingExternalId !== a.externalId
      ) {
        // Two posted rows with different provider ids: the bank says they are separate.
        continue;
      }
      out.push({
        type: 'duplicate',
        transaction: b,
        message: `${b.name || b.rawName} was charged twice (${(Math.abs(b.amount) / 100).toFixed(2)} ${b.currency}). Check whether both are real.`,
      });
    }
  }
  const byMerchant = new Map<string, number[]>();
  for (const t of history.filter(usable)) {
    const key = `${t.currency}|${merchantKey(t.rawName)}`;
    byMerchant.set(key, [...(byMerchant.get(key) ?? []), Math.abs(t.amount)]);
  }
  for (const t of sorted) {
    const others = byMerchant.get(`${t.currency}|${merchantKey(t.rawName)}`) ?? [];
    if (others.length < 3) continue;
    const typical = [...others].sort((x, y) => x - y)[Math.floor(others.length / 2)]!;
    if (Math.abs(t.amount) > typical * 3 && Math.abs(t.amount) - typical >= 2_000) {
      out.push({
        type: 'unusual',
        transaction: t,
        message: `${t.name || t.rawName} is ${(Math.abs(t.amount) / 100).toFixed(2)} ${t.currency}, about ${Math.round(Math.abs(t.amount) / typical)}x the usual ${(typical / 100).toFixed(2)}.`,
      });
    }
  }
  return out;
}

/** At most this many in one night. */
const LATE_MOST = 8;

interface LateRow {
  id: string;
  amount: number;
  currency: string;
  created_at: string;
  purchase_id: string;
  name: string;
  raw_name: string;
  date: string;
  /** Of the alert this purchase has already. */
  raised_at: string | null;
  message: string | null;
  dismissed_at: string | null;
}

/** "$10.00", "$10.00 and $25.00", "$10.00, $25.00 and $5.00". */
const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/**
 * Money you said would come back for a purchase, and that isn't there after 30
 * days. A purchase has one alert, which names every amount that is late. One
 * you put away comes back only when another amount has become late since.
 */
export async function lateMoneyBack(
  db: D1Database,
  today: string,
  now: string,
): Promise<D1PreparedStatement[]> {
  // Written down on the 1st, it is late on the 31st.
  const lateBefore = (day: string) => addDays(day, 1 - EXPECTED_DAYS);
  const { results } = await db
    .prepare(
      `SELECT m.id, m.amount, m.currency, m.created_at, t.id AS purchase_id, t.name, t.raw_name,
        t.date, a.created_at AS raised_at, a.message, a.dismissed_at
      FROM money_back m JOIN transactions t ON t.id = m.purchase_id
      LEFT JOIN alerts a ON a.type = 'money_back' AND a.transaction_id = t.id
      WHERE m.status = 'expected' AND m.created_at < ?
      ORDER BY m.created_at, m.id`,
    )
    .bind(lateBefore(today))
    .all<LateRow>();
  const byPurchase = new Map<string, LateRow[]>();
  for (const row of results)
    byPurchase.set(row.purchase_id, [...(byPurchase.get(row.purchase_id) ?? []), row]);

  return [...byPurchase.values()]
    .flatMap((rows) => {
      const [first] = rows;
      const { raised_at: raisedAt } = first!;
      const amounts = listed(rows.map((m) => formatMoney(m.amount, m.currency)));
      const message = `${amounts} should have come back for ${first!.name || first!.raw_name} (${formatShortDate(first!.date)}), and ${rows.length > 1 ? "haven't" : "hasn't"} yet. Ask the shop or the card company.`;
      // What was late on the day of the alert is named in it.
      const isNew = (m: LateRow) =>
        raisedAt === null || m.created_at >= lateBefore(raisedAt.slice(0, 10));
      if (first!.dismissed_at !== null ? !rows.some(isNew) : first!.message === message) return [];
      return [{ rows, message }];
    })
    .slice(0, LATE_MOST)
    .map(({ rows, message }) =>
      db
        .prepare(
          `INSERT INTO alerts
          (id, type, transaction_id, recurring_id, message, amount, currency, created_at)
          SELECT ?1, 'money_back', ?2, NULL, ?3, ?4, ?5, ?6
          WHERE (SELECT count(*) FROM money_back
            WHERE status = 'expected' AND id IN (SELECT value FROM json_each(?7))) = ?8
          ON CONFLICT (type, transaction_id) WHERE transaction_id IS NOT NULL
          DO UPDATE SET message = excluded.message, amount = excluded.amount,
            created_at = excluded.created_at, dismissed_at = NULL`,
        )
        .bind(
          newId('alr'),
          rows[0]!.purchase_id,
          message,
          rows.reduce((sum, m) => sum + m.amount, 0),
          rows[0]!.currency,
          now,
          JSON.stringify(rows.map((m) => m.id)),
          rows.length,
        ),
    );
}

export async function runAlerts(
  env: Env,
  today = new Date().toISOString().slice(0, 10),
): Promise<AiJobResponse> {
  const db = env.DB;
  const recent = await selectAll(db, transactionsTable, 'date >= ?', [addDays(today, -30)]);
  const history = await selectAll(db, transactionsTable, 'date >= ? AND date < ?', [
    addDays(today, -400),
    addDays(today, -30),
  ]);
  const proposals = findAlerts(recent, history);
  const now = nowIso();
  const late = await lateMoneyBack(db, today, now);
  await batchInChunks(db, [
    ...late,
    ...proposals.map((p) =>
      db
        .prepare(
          'INSERT OR IGNORE INTO alerts (id, type, transaction_id, recurring_id, message, amount, currency, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)',
        )
        .bind(
          newId('alr'),
          p.type,
          p.transaction.id,
          p.message,
          Math.abs(p.transaction.amount),
          p.transaction.currency,
          now,
        ),
    ),
  ]);
  return { job: 'alerts', changed: proposals.length + late.length, usedAi: false, note: null };
}
