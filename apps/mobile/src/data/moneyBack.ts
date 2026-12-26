import {
  estimateCashBack,
  indexMoneyBack,
  moneyBackByLine,
  moneyBackByPurchase,
  type CardRewards,
  type FinanceDataset,
  type Id,
  type MinorUnits,
  type MoneyBackIndex,
  type Transaction,
  type TreatmentContext,
} from '@manaclaude/shared';
import { memoOn } from './memo';

/** What came back for purchases, as the lists and the totals need it. */
export interface MoneyBackLookups extends MoneyBackIndex {
  /** Entries that are tied to a purchase, and the lines of a split one. */
  credits: readonly Transaction[];
  /** What came back for your own part of a purchase, by the id of the entry or the line of it. */
  back: ReadonlyMap<Id, MinorUnits>;
  /** What came back for whole purchases, by their id. Both only as far as the totals count it. */
  came: ReadonlyMap<Id, MinorUnits>;
  /** Cash back a card will pay, about, by the purchase. Empty until a card has rates. */
  cashBack: ReadonlyMap<Id, MinorUnits>;
}

const NO_ROWS: NonNullable<FinanceDataset['moneyBack']> = [];
const NOTHING: ReadonlyMap<Id, MinorUnits> = new Map();

export function moneyBackLookups(
  data: Pick<FinanceDataset, 'transactions' | 'moneyBack'>,
  transactionsById: ReadonlyMap<Id, Transaction>,
  treatment: TreatmentContext,
  cardRewards: Readonly<Record<Id, CardRewards>> | undefined,
): MoneyBackLookups {
  const rows = data.moneyBack ?? NO_ROWS;
  const index = memoOn(data.transactions, 'moneyBack', rows, () =>
    indexMoneyBack(rows, transactionsById),
  );
  const credits =
    index.byCredit.size === 0
      ? []
      : data.transactions.filter((t) => index.byCredit.has(t.splitParentId ?? t.id));
  return {
    ...index,
    credits,
    back: moneyBackByLine(credits, treatment),
    came: moneyBackByPurchase(credits, treatment),
    cashBack:
      cardRewards && Object.keys(cardRewards).length > 0
        ? estimateCashBack(data.transactions, cardRewards, { moneyBack: rows })
        : NOTHING,
  };
}
