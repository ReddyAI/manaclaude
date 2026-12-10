import { addDays, type LocalDate } from '@manaclaude/shared';

interface DateRange {
  from: LocalDate;
  through: LocalDate;
}

function progressStatus(quote: string, target: DateRange | null, verified: DateRange | null) {
  if (quote === 'USD') return 'base';
  if (!target) return 'no_history';
  if (!verified) return 'unverified';
  return verified.from <= target.from && verified.through >= target.through
    ? 'caught_up'
    : 'partial';
}

/** Read the scheduler's target and committed checkpoints in the same D1 snapshot. */
export async function fxBackfillProgress(
  db: D1Database,
  quotes: readonly string[],
  now = new Date(),
) {
  const { results } = await db
    .prepare(
      `WITH oldest AS (SELECT min(date) AS date FROM transactions)
       SELECT requested.value AS quote, oldest.date AS oldest_date, p.start_date, p.next_date
       FROM json_each(?) AS requested
       CROSS JOIN oldest
       LEFT JOIN fx_backfill_progress p ON p.quote = requested.value
       ORDER BY requested.value`,
    )
    .bind(JSON.stringify(quotes))
    .all<{
      quote: string;
      oldest_date: LocalDate | null;
      start_date: LocalDate | null;
      next_date: LocalDate | null;
    }>();
  const from = results[0]?.oldest_date;
  const through = addDays(now.toISOString().slice(0, 10), -1);
  const target = from && from <= through ? { from, through } : null;

  return {
    base: 'USD' as const,
    source: 'frankfurter_ecb' as const,
    target,
    quotes: results.map((row) => {
      const verified =
        row.quote !== 'USD' && row.start_date && row.next_date
          ? { from: row.start_date, through: addDays(row.next_date, -1) }
          : null;
      return { quote: row.quote, verified, status: progressStatus(row.quote, target, verified) };
    }),
  };
}
