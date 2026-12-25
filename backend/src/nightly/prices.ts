import {
  MARKET_DATA_PROVIDERS,
  historyWithFallback,
  type DailyClose,
  type MarketDataProvider,
  type SymbolRef,
} from '@manaclaude/connectors';
import {
  addDays,
  addMonths,
  decToNumber,
  monthOf,
  type ConnectorContext,
  type LocalDate,
  type PricePoint,
  type Security,
} from '@manaclaude/shared';
import type { Env } from '../env';
import { bulkInsertSpecs, toStatement } from '../db/bulk';
import { fromRow } from '../db/table';
import { pricesTable, securitiesTable } from '../db/tables';
import { workerSecretsFor } from '../sync/secrets';

/**
 * Closing prices for what is held, from Yahoo Finance and, where a key is set,
 * from Twelve Data, Tiingo or EODHD. Every sync leaves the brokers' own price of
 * the day (sync/apply.ts), so the day's movers work without any of these; they
 * add the days in between, two years of history and the S&P 500 to compare with.
 * A service that doesn't answer costs nothing but the update.
 */

/** Every trading day is kept this long; before that, the last close of each month. */
const DAILY_DAYS = 14;
const HISTORY_MONTHS = 24;
/** A short look back reaches over the daily closes and what was missed while a service was down. */
const LOOK_BACK_DAYS = 21;
/** Securities read in one step, and how much of that room two years of one of them takes. */
const PAGE = 4;
const LONG = 3;
/** Requests one step may make, far under the 50 of a Free plan invocation. */
const REQUESTS = 24;
/** Sorts before every id: the night's one-off work is done. */
const STARTED = '!';

const BENCHMARK: Security = {
  id: 'sec_sp500',
  symbol: 'SPY',
  name: 'S&P 500 ETF',
  type: 'etf',
  exchange: null,
  currency: 'USD',
  isin: null,
  assetClass: 'us_stocks',
  isBenchmark: true,
};

export interface PricesResult {
  /** Where the next step goes on; null when every security was looked at. */
  after: string | null;
  writes: D1PreparedStatement[];
}

interface Row {
  security: Security;
  /** Oldest close on file. */
  first: LocalDate | null;
  /** What the broker said a unit is worth last. */
  held: string | null;
}

export async function pricesStep(
  env: Env,
  after: string,
  day: LocalDate,
  now: Date,
  doFetch: typeof fetch = fetch,
  providers: readonly MarketDataProvider[] = MARKET_DATA_PROVIDERS,
): Promise<PricesResult> {
  const db = env.DB;
  if (after === '') return { after: STARTED, writes: startWrites(db, day) };

  const page = await db
    .prepare(
      `SELECT s.*, (SELECT MIN(p.date) FROM prices p WHERE p.security_id = s.id) AS first_close,
        (SELECT h.price FROM holdings h WHERE h.security_id = s.id ORDER BY h.price_as_of DESC LIMIT 1) AS held_price
      FROM securities s
      WHERE s.id > ? AND s.type NOT IN ('cash', 'option', 'bond')
        AND (s.is_benchmark = 1
          OR EXISTS (SELECT 1 FROM holdings h WHERE h.security_id = s.id)
          OR EXISTS (SELECT 1 FROM investment_activities a WHERE a.security_id = s.id AND a.date >= ?))
      ORDER BY s.id LIMIT ?`,
    )
    .bind(after, addMonths(day, -HISTORY_MONTHS), PAGE)
    .all<Record<string, unknown>>();
  const rows: Row[] = page.results.map((r) => ({
    security: fromRow(securitiesTable, r),
    first: (r.first_close as string | null) ?? null,
    held: (r.held_price as string | null) ?? null,
  }));
  if (rows.length === 0) return { after: null, writes: [] };

  const ctx = context(env, now, doFetch);
  let left = [...providers];
  const read = async (security: Security, from: LocalDate): Promise<DailyClose[]> => {
    if (left.length === 0) return [];
    const { value, attempts } = await historyWithFallback(ctx, left, refOf(security), from, day);
    for (const a of attempts) {
      if (a.outcome !== 'error' && a.outcome !== 'key_rejected') continue;
      // One that is down or turns us away is left alone for the rest of the step.
      left = left.filter((p) => p.id !== a.provider);
      console.error('Prices unavailable', a.provider, a.outcome, a.message);
    }
    return value ?? [];
  };

  const stored = await recentCloses(db, rows, addDays(day, -LOOK_BACK_DAYS));
  const found: { security: Security; closes: PricePoint[]; from: LocalDate; to: LocalDate }[] = [];
  let room = PAGE;
  let last = after;
  for (const row of rows) {
    const { security } = row;
    let long = needsHistory(row, day);
    if (room < PAGE && room < (long ? LONG : 1)) break;
    let closes = usable(await read(security, startOf(long, day)), row);
    // A close that changed by this much was split since: all that is on file is in old units.
    if (!long && closes.length > 0 && restated(closes, stored.get(security.id))) {
      long = true;
      closes = usable(await read(security, startOf(long, day)), row);
    }
    room -= long ? LONG : 1;
    last = security.id;
    if (closes.length > 0)
      found.push({
        security,
        closes: thin(closes, day),
        from: closes[0]!.date,
        to: closes[closes.length - 1]!.date,
      });
    if (room <= 0) break;
  }
  if (found.length === 0) return { after: last, writes: [] };
  return {
    after: last,
    writes: [
      // Days in between that the market has no close for, such as a sync's price on a holiday.
      db
        .prepare(
          `DELETE FROM prices WHERE EXISTS (SELECT 1 FROM json_each(?) f
            WHERE json_extract(f.value, '$.id') = prices.security_id
              AND prices.date BETWEEN json_extract(f.value, '$.from') AND json_extract(f.value, '$.to')
              AND prices.date NOT IN (SELECT value FROM json_each(json_extract(f.value, '$.days'))))`,
        )
        .bind(
          JSON.stringify(
            found.map((f) => ({
              id: f.security.id,
              from: f.from,
              to: f.to,
              days: f.closes.map((c) => c.date),
            })),
          ),
        ),
      ...bulkInsertSpecs(
        pricesTable,
        found.flatMap((f) => f.closes),
        'upsert',
      ).map((s) => toStatement(db, s)),
    ],
  };
}

/** Once a night: something to compare with, and older days thinned to the last of each month. */
function startWrites(db: D1Database, day: LocalDate): D1PreparedStatement[] {
  const b = BENCHMARK;
  return [
    // A fund of the S&P 500 already held does for the comparison too.
    db
      .prepare(
        `UPDATE securities SET is_benchmark = 1
        WHERE id = (SELECT MIN(id) FROM securities WHERE symbol = ? AND currency = ?)
          AND NOT EXISTS (SELECT 1 FROM securities WHERE is_benchmark = 1)`,
      )
      .bind(b.symbol, b.currency),
    db
      .prepare(
        `INSERT OR IGNORE INTO securities (id, symbol, name, type, exchange, currency, isin, asset_class, is_benchmark)
        SELECT ?, ?, ?, ?, NULL, ?, NULL, ?, 1
        WHERE EXISTS (SELECT 1 FROM holdings) AND NOT EXISTS (SELECT 1 FROM securities WHERE is_benchmark = 1)`,
      )
      .bind(b.id, b.symbol, b.name, b.type, b.currency, b.assetClass),
    db
      .prepare(
        `DELETE FROM prices WHERE date < ?1 AND EXISTS (SELECT 1 FROM prices p
          WHERE p.security_id = prices.security_id AND p.date > prices.date
            AND substr(p.date, 1, 7) = substr(prices.date, 1, 7))`,
      )
      .bind(addDays(day, -DAILY_DAYS)),
  ];
}

function context(env: Env, now: Date, doFetch: typeof fetch): ConnectorContext {
  let requests = 0;
  return {
    secrets: Object.assign(
      {},
      ...['twelve_data', 'tiingo', 'eodhd'].map((id) => workerSecretsFor(env, id)),
    ) as Record<string, string>,
    fetch: (async (url: string, init?: RequestInit) => {
      if (++requests > REQUESTS) throw new Error('no requests left in this step');
      return doFetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8_000) });
    }) as unknown as ConnectorContext['fetch'],
    now: () => now,
  };
}

const refOf = (s: Security): SymbolRef => ({
  symbol: s.symbol,
  exchange: s.exchange,
  kind: s.type === 'crypto' ? 'crypto' : 'equity',
  currency: s.currency,
});

const startOf = (long: boolean, day: LocalDate): LocalDate =>
  long ? addMonths(day, -HISTORY_MONTHS) : addDays(day, -LOOK_BACK_DAYS);

/**
 * Two years are read once. Without anything older than a few weeks they are
 * still to come; one with a shorter past (a new listing, or a service that was
 * down at first) is asked about again on the first of each month.
 */
function needsHistory({ first }: Row, day: LocalDate): boolean {
  if (first === null || first > addDays(day, -45)) return true;
  return first > addMonths(day, -(HISTORY_MONTHS - 1)) && day.endsWith('-01');
}

/**
 * The closes as they are kept, one per day and oldest first. Prices in another
 * currency, or nowhere near what the broker says, belong to something else with
 * the same symbol.
 */
function usable(closes: readonly DailyClose[], { security, held }: Row): PricePoint[] {
  const byDay = new Map<LocalDate, PricePoint>();
  for (const c of closes)
    if (c.currency === security.currency && decToNumber(c.close) > 0)
      byDay.set(c.date, {
        securityId: security.id,
        date: c.date,
        close: c.close,
        currency: c.currency,
      });
  const out = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  const newest = out.at(-1);
  const price = held === null ? 0 : decToNumber(held);
  if (newest && price > 0 && apart(decToNumber(newest.close), price, 2)) return [];
  return out;
}

const apart = (a: number, b: number, times: number) => a > b * times || b > a * times;

/** True when a day on file has a very different close now. */
function restated(
  closes: readonly PricePoint[],
  before: ReadonlyMap<LocalDate, string> | undefined,
) {
  return closes.some((c) => {
    const old = before?.get(c.date);
    return old !== undefined && apart(decToNumber(old), decToNumber(c.close), 1.5);
  });
}

/** Every recent day, and the last one of each month before them. */
function thin(closes: readonly PricePoint[], day: LocalDate): PricePoint[] {
  const daily = addDays(day, -DAILY_DAYS);
  return closes.filter(
    (c, i) => c.date >= daily || monthOf(closes[i + 1]?.date ?? '') !== monthOf(c.date),
  );
}

async function recentCloses(db: D1Database, rows: readonly Row[], from: LocalDate) {
  const found = await db
    .prepare(
      `SELECT security_id, date, close FROM prices
      WHERE security_id IN (SELECT value FROM json_each(?)) AND date >= ?`,
    )
    .bind(JSON.stringify(rows.map((r) => r.security.id)), from)
    .all<{ security_id: string; date: string; close: string }>();
  const out = new Map<string, Map<LocalDate, string>>();
  for (const r of found.results) {
    const days = out.get(r.security_id) ?? new Map<LocalDate, string>();
    days.set(r.date, r.close);
    out.set(r.security_id, days);
  }
  return out;
}
