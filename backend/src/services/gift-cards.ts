import {
  giftCardsWorth,
  type CurrencyCode,
  type LocalDate,
  type MinorUnits,
  type Pass,
  type Settings,
} from '@manaclaude/shared';
import { selectAll } from '../db/table';
import { passesTable } from '../db/tables';

/** The gift cards net worth is worked out with: none, unless the setting counts them. */
export async function countedGiftCards(
  db: D1Database,
  settings: Pick<Settings, 'giftCardsInNetWorth'>,
): Promise<Pass[]> {
  if (!settings.giftCardsInNetWorth) return [];
  return selectAll(db, passesTable, "kind = 'gift_card' AND archived = 0");
}

/** What was left on them on a day, in one currency. One without an exchange rate adds nothing. */
export function giftCardsTotal(
  cards: readonly Pass[],
  date: LocalDate,
  convert: (amount: MinorUnits, currency: CurrencyCode) => MinorUnits | null,
): MinorUnits {
  return [...giftCardsWorth(cards, date)].reduce(
    (sum, [currency, amount]) => sum + (convert(amount, currency) ?? 0),
    0,
  );
}
