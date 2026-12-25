import type { CurrencyCode, Id, LocalDate, MinorUnits } from '../model/common';
import type { Holding, InvestmentActivity, PricePoint, Security } from '../model/investment';
import { daysBetween } from '../dates/dates';
import { cmpDec, decToNumber } from '../money/decimal';
import { fromMajor } from '../money/money';

/**
 * How much a position moved on its last trading day: the price a holding has
 * now against the close of the trading day before it. Pure functions; amounts
 * stay in the currency of the security.
 */

/** Which market sets a price, and so which day the price belongs to. */
export type Market = 'us' | 'india' | 'crypto';

export function marketOf(s: Pick<Security, 'exchange' | 'type' | 'currency'>): Market {
  if (s.type === 'crypto' || s.exchange === 'CRYPTO') return 'crypto';
  if (s.exchange === 'NSE' || s.exchange === 'BSE' || s.currency === 'INR') return 'india';
  return 'us';
}

const MINUTE = 60_000;

/** The nth Sunday of a month in UTC (0 = January). */
function nthSunday(year: number, month: number, n: number): number {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return Date.UTC(year, month, 1 + ((7 - first) % 7) + (n - 1) * 7);
}

/** New York's distance from UTC in minutes: summer time runs from the second Sunday of March to the first of November. */
function newYorkOffset(at: Date): number {
  const year = at.getUTCFullYear();
  const start = nthSunday(year, 2, 2) + 7 * 60 * MINUTE;
  const end = nthSunday(year, 10, 1) + 6 * 60 * MINUTE;
  return at.getTime() >= start && at.getTime() < end ? -240 : -300;
}

/** Minutes after local midnight at which trading starts. */
const OPENS = { us: 9 * 60 + 30, india: 9 * 60 + 15 };

/**
 * The trading day a price read at this moment belongs to. Before the opening
 * and at weekends that is still the last session. Coins trade all the time, so
 * theirs is the day in UTC. Holidays are not known here: a price read on one
 * counts as that day's and equals the one before.
 */
export function tradingDay(market: Market, at: Date): LocalDate {
  if (market === 'crypto') return at.toISOString().slice(0, 10);
  const offset = market === 'india' ? 330 : newYorkOffset(at);
  const local = new Date(at.getTime() + offset * MINUTE);
  if (local.getUTCHours() * 60 + local.getUTCMinutes() < OPENS[market])
    local.setUTCDate(local.getUTCDate() - 1);
  while (local.getUTCDay() === 0 || local.getUTCDay() === 6)
    local.setUTCDate(local.getUTCDate() - 1);
  return local.toISOString().slice(0, 10);
}

/** Closes by security, oldest first. */
export type Closes = ReadonlyMap<Id, readonly PricePoint[]>;

export function closesBySecurity(prices: readonly PricePoint[]): Closes {
  const out = new Map<Id, PricePoint[]>();
  for (const p of prices) {
    const list = out.get(p.securityId);
    if (list) list.push(p);
    else out.set(p.securityId, [p]);
  }
  for (const list of out.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

/**
 * The last day of each month among these, the newest one included: recent
 * closes are kept for every day and older ones only once a month, which a
 * chart of a longer time would show as a stretched last fortnight.
 */
export function monthEnds<T extends { date: LocalDate }>(points: readonly T[]): T[] {
  return points.filter((p, i) => points[i + 1]?.date.slice(0, 7) !== p.date.slice(0, 7));
}

export interface DayMove {
  /** The trading day the change belongs to. */
  day: LocalDate;
  /** What the position gained or lost that day. */
  change: MinorUnits;
  /** The price's change, 0.012 for 1.2%. */
  pct: number;
  currency: CurrencyCode;
}

/** The close before can be this many days older: a long weekend. */
const MAX_GAP = 5;

/**
 * The change on the last trading day. Null when no close from the days before
 * is known, so there is nothing to compare with. A split is taken out of the
 * price before it, and units bought that day count from what they cost.
 */
export function dayMove(
  holding: Holding,
  security: Security,
  closes: Closes,
  activities: readonly InvestmentActivity[] = [],
): DayMove | null {
  const day = tradingDay(marketOf(security), new Date(holding.priceAsOf));
  const before = closes.get(holding.securityId)?.findLast((p) => p.date < day);
  if (!before || before.currency !== holding.currency || daysBetween(before.date, day) > MAX_GAP)
    return null;
  let from = decToNumber(before.close);
  const to = decToNumber(holding.price);
  if (from <= 0 || to <= 0 || cmpDec(holding.quantity, '0') <= 0) return null;

  let bought = 0;
  let paid = 0;
  for (const a of activities) {
    if (a.securityId !== holding.securityId || a.date > day || a.date <= before.date) continue;
    if (a.type === 'split' && a.splitRatio && decToNumber(a.splitRatio) > 0) {
      // A close read after the split has it taken out already: then the price is nearer to it as it is.
      const without = from / decToNumber(a.splitRatio);
      if (Math.abs(Math.log(to / without)) < Math.abs(Math.log(to / from))) from = without;
    } else if (
      (a.type === 'buy' || a.type === 'reinvest') &&
      a.accountId === holding.accountId &&
      a.quantity &&
      a.price
    ) {
      bought += decToNumber(a.quantity);
      paid += decToNumber(a.quantity) * decToNumber(a.price);
    }
  }
  const held = Math.max(0, decToNumber(holding.quantity) - bought);
  const units = Math.min(bought, decToNumber(holding.quantity));
  const moved = held * (to - from) + (bought > 0 ? units * (to - paid / bought) : 0);
  return {
    day,
    change: fromMajor(moved, holding.currency),
    pct: to / from - 1,
    currency: holding.currency,
  };
}
