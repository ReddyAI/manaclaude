import { useMemo } from 'react';
import {
  allocationByClass,
  closesBySecurity,
  dayMove,
  daysBetween,
  formatShortDate,
  summarizePosition,
  type Holding,
  type LocalDate,
} from '@manaclaude/shared';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { skippedItemsText } from '../currency/missingRates';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The day a price moved: "today", "yesterday", "on Friday", "on Nov 2". */
export function dayWords(day: LocalDate, today: LocalDate): string {
  const ago = daysBetween(day, today);
  // Where the market is ahead of you, its day may have started already.
  if (ago <= 0) return 'today';
  if (ago === 1) return 'yesterday';
  return ago < 7
    ? `on ${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}`
    : `on ${formatShortDate(day, today)}`;
}

/**
 * Every position with what they add up to, biggest first. Net worth and
 * Investments both read it, so they always show the same value and gain. The
 * gain counts only positions whose cost is known: wallets and most crypto
 * exchanges don't say, and their whole value would look like profit.
 */
export function useInvested() {
  const data = useFinance();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  return useMemo(() => {
    const securities = new Map(data.securities.map((s) => [s.id, s]));
    const worth = (h: Holding, cur = currency) => display.convert(h.marketValue, h.currency, cur);
    const closes = closesBySecurity(data.prices);
    const positions = data.holdings
      .map((h) => {
        const sec = securities.get(h.securityId);
        return {
          h,
          sec,
          summary: summarizePosition(h, data.taxLots, today),
          value: worth(h) ?? 0,
          /** What it did on its last trading day; null with no close to compare with. */
          move: sec ? dayMove(h, sec, closes, data.activities) : null,
        };
      })
      .sort((a, b) => b.value - a.value);
    const symbol = (p: (typeof positions)[number]) => p.sec?.symbol ?? p.h.securityId;
    // Totals leave out what has no exchange rate; it is named under them, once per symbol.
    const skipped = new Map(
      positions
        .filter((p) => worth(p.h) === null)
        .map((p) => [`${symbol(p)}|${p.h.currency}`, { name: symbol(p), currency: p.h.currency }]),
    );
    const known = positions.filter((p) => p.summary.costKnown);
    const moved = positions.flatMap(({ h, move }) =>
      move && worth(h) !== null ? [{ h, move }] : [],
    );
    const change = moved.reduce(
      (s, { move }) => s + (display.convert(move.change, move.currency, currency) ?? 0),
      0,
    );
    const before = moved.reduce((s, { h }) => s + (worth(h) ?? 0), 0) - change;
    const days = new Set(moved.map(({ move }) => move.day));
    return {
      positions,
      /** The last trading day of everything together, in the report currency; null when no price can be compared. */
      day:
        moved.length === 0
          ? null
          : {
              change,
              pct: before > 0 ? change / before : null,
              when:
                days.size === 1 ? dayWords(moved[0]!.move.day, today) : 'on the last trading day',
            },
      totals: display.dual((cur) => ({
        value: positions.reduce((s, p) => s + (worth(p.h, cur) ?? 0), 0),
        gain: known.reduce(
          (s, p) => s + (display.convert(p.summary.unrealized, p.h.currency, cur) ?? 0),
          0,
        ),
      })),
      /** False when no position says what it cost, so there is no gain to show. */
      hasGain: known.length > 0,
      /** Symbols of the positions the gain leaves out. */
      costUnknown: [
        ...new Set(positions.filter((p) => !p.summary.costKnown).map((p) => symbol(p))),
      ],
      allocation: allocationByClass(data.holdings, data.securities, (h) => worth(h) ?? 0),
      noRate: skippedItemsText([...skipped.values()], currency, 'holdings'),
    };
  }, [
    data.holdings,
    data.securities,
    data.taxLots,
    data.prices,
    data.activities,
    today,
    display,
    currency,
  ]);
}

export type Position = ReturnType<typeof useInvested>['positions'][number];

/** "The gain leaves out BTC and ETH: their cost is not known." */
export function costUnknownText(symbols: readonly string[]): string | null {
  if (symbols.length === 0) return null;
  const names =
    symbols.length <= 3
      ? symbols.join(symbols.length === 2 ? ' and ' : ', ')
      : `${symbols.length} positions`;
  return `The gain leaves out ${names}: ${symbols.length === 1 ? 'its' : 'their'} cost isn't known.`;
}
