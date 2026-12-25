import { passBalance, type Pass } from '../api/passes';
import { addDays } from '../dates/dates';
import type { CurrencyCode, LocalDate, MinorUnits } from '../model/common';

/**
 * What the gift cards were worth on a day, by currency, for the setting that
 * counts them in net worth. A card counts from the day it was added, or from
 * its first entry where that is earlier, until it runs out. Archived cards
 * are put away and never count.
 */
export function giftCardsWorth(
  passes: readonly Pass[],
  date: LocalDate,
): Map<CurrencyCode, MinorUnits> {
  const worth = new Map<CurrencyCode, MinorUnits>();
  // `createdAt` is in UTC, which can be a day ahead of the day you added it.
  const madeBy = addDays(date, 1);
  for (const pass of passes) {
    const { currency, startingBalance, expiresOn } = pass;
    if (pass.archived || startingBalance === null || currency === null) continue;
    if (expiresOn !== null && expiresOn < date) continue;
    const entries = pass.entries.filter((e) => e.date <= date);
    if (entries.length === 0 && pass.createdAt.slice(0, 10) > madeBy) continue;
    const left = passBalance({ startingBalance, entries }) ?? 0;
    if (left > 0) worth.set(currency, (worth.get(currency) ?? 0) + left);
  }
  return worth;
}
