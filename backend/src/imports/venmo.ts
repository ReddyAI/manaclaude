import { addDays, daysBetween, type ImportPreviewRow, type Transaction } from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { transactionsTable } from '../db/tables';
import { pairInOrder } from '../util/pairs';

/**
 * A payment Venmo took straight from a bank or card is on that account's own
 * list too, as "VENMO PAYMENT 1029384". Its row in Venmo's file says who got
 * the money and what for. Saving puts both on the bank's line, so the category
 * and the split you gave it stay, and it counts once.
 */

/** By its own clock the bank can be a day early, and it can take three working days. */
const DAYS_EARLY = 1;
const DAYS_LATE = 5;

/** The bank's lines for Venmo that are no side of a transfer and have no name from Venmo yet. */
const FREE_LINES = `split_parent_id IS NULL AND transfer_link_id IS NULL AND raw_name LIKE '%venmo%'
  AND coalesce(external_id, '') NOT LIKE 'venmo:%' AND NOT EXISTS (
    SELECT 1 FROM import_metadata_merges m WHERE m.transaction_id = transactions.id
      AND m.undo_outcome IS NULL AND m.source_identity LIKE 'external:venmo:%')`;

/** The bank's own line for each payment that has one, by the file's line. */
export async function findBankLines(
  db: D1Database,
  rows: readonly ImportPreviewRow[],
): Promise<Map<number, Transaction>> {
  const paid = rows.filter((r) => r.paidWith && r.externalId && r.matchedTransactionId === null);
  if (paid.length === 0) return new Map();
  const dates = paid.map((r) => r.date).sort();
  const lines = await selectAll(
    db,
    transactionsTable,
    `amount IN (SELECT value FROM json_each(?)) AND currency = ? AND date >= ? AND date <= ?
     AND account_id NOT IN (SELECT value FROM json_each(?)) AND ${FREE_LINES}`,
    [
      JSON.stringify([...new Set(paid.map((r) => r.amount))]),
      paid[0]!.currency,
      addDays(dates[0]!, -DAYS_EARLY),
      addDays(dates.at(-1)!, DAYS_LATE),
      JSON.stringify([...new Set(rows.flatMap((r) => r.accountId ?? []))]),
    ],
  );
  const pairs = pairInOrder(paid, lines, (row, line) => {
    const days = daysBetween(row.date, line.date);
    return line.amount === row.amount && days >= -DAYS_EARLY && days <= DAYS_LATE;
  });
  return new Map(pairs.map(([row, line]) => [row.line, line]));
}

/** The lines a preview found, as they are now: gone from here when something else took them. */
export async function bankLinesNow(
  db: D1Database,
  rows: readonly ImportPreviewRow[],
): Promise<Map<string, Transaction>> {
  const wanted = rows.filter((r) => r.bankLine);
  if (wanted.length === 0) return new Map();
  const lines = await selectAll(
    db,
    transactionsTable,
    `id IN (SELECT value FROM json_each(?)) AND ${FREE_LINES}`,
    [JSON.stringify(wanted.map((r) => r.matchedTransactionId))],
  );
  return new Map(lines.map((line) => [line.id, line]));
}
