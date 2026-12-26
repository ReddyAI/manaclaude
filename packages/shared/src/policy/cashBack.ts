import type { Id, LocalDate, MinorUnits } from '../model/common';
import {
  ACTIVE_MONEY_BACK_STATUSES,
  type CardRewards,
  type CashBackRate,
  type MoneyBack,
} from '../model/moneyBack';
import type { Transaction } from '../model/transaction';

/**
 * Cash back a card will pay, worked out from the rates you typed in. It is a
 * guess: which purchases count, and under which category, is up to the card
 * company. American Express leaves services and entertainment out of its 3% for
 * online shopping, for one.
 */

type Rewards = Readonly<Record<Id, CardRewards>>;

/** "3" of 10000 is 300. Rounded to the cent, a half up. */
const percentOf = (amount: MinorUnits, percent: string | undefined): number =>
  (amount * Number(percent ?? 0)) / 100;

const earns = (t: Transaction): boolean =>
  t.amount < 0 &&
  t.splitParentId === null &&
  t.kind === 'regular' &&
  !t.excluded &&
  t.transferLinkId === null;

/**
 * What every purchase on cards with rates earns, by its id. A refund takes its
 * part back; an offer doesn't. What a purchase earns above a yearly limit is
 * worked out from all purchases of that year, also those from before `since`.
 */
export function estimateCashBack(
  transactions: readonly Transaction[],
  rewards: Rewards,
  books: { moneyBack?: readonly MoneyBack[] } = {},
): ReadonlyMap<Id, MinorUnits> {
  const out = new Map<Id, MinorUnits>();
  const cards = Object.entries(rewards).filter(
    ([, r]) => Number(r.rest ?? 0) > 0 || r.rates.length > 0,
  );
  if (cards.length === 0) return out;

  const refunded = new Map<Id, MinorUnits>();
  for (const m of books.moneyBack ?? [])
    if (m.kind === 'refund' && m.purchaseId && ACTIVE_MONEY_BACK_STATUSES.includes(m.status))
      refunded.set(m.purchaseId, (refunded.get(m.purchaseId) ?? 0) + m.amount);

  const byCard = new Map<Id, Transaction[]>(cards.map(([id]) => [id, []]));
  for (const t of transactions) if (earns(t)) byCard.get(t.accountId)?.push(t);

  for (const [accountId, card] of cards) {
    const rates = new Map<Id, CashBackRate>(card.rates.map((r) => [r.categoryId, r]));
    /** Bought so far at each rate, by year. */
    const used = new Map<string, MinorUnits>();
    const purchases = byCard
      .get(accountId)!
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    for (const t of purchases) {
      const paid = Math.max(0, -t.amount - (refunded.get(t.id) ?? 0));
      const rate = t.categoryId === null ? undefined : rates.get(t.categoryId);
      let earned: number;
      if (!rate) earned = percentOf(paid, card.rest);
      else {
        const year = `${t.date.slice(0, 4)}|${rate.categoryId}`;
        const before = used.get(year) ?? 0;
        used.set(year, before + paid);
        const room = rate.yearlyLimit === undefined ? paid : Math.max(0, rate.yearlyLimit - before);
        const atRate = Math.min(paid, room);
        earned = percentOf(atRate, rate.percent) + percentOf(paid - atRate, card.rest);
      }
      const amount = Math.round(earned);
      if (amount > 0 && t.date >= card.since) out.set(t.id, amount);
    }
  }
  return out;
}

/**
 * The rates of every card once one category was merged into another: what the
 * old one earned goes on under the new one. Where a card has a rate for both,
 * the new one's stays. The same object when no card has a rate for the old one.
 */
export function mergeCashBackRates<T extends Rewards | undefined>(
  rewards: T,
  fromId: Id,
  intoId: Id,
): T {
  const has = (card: CardRewards, id: Id) => card.rates.some((r) => r.categoryId === id);
  if (!rewards || !Object.values(rewards).some((card) => has(card, fromId))) return rewards;
  return Object.fromEntries(
    Object.entries(rewards).map(([id, card]) => [
      id,
      {
        ...card,
        rates: has(card, intoId)
          ? card.rates.filter((r) => r.categoryId !== fromId)
          : card.rates.map((r) => (r.categoryId === fromId ? { ...r, categoryId: intoId } : r)),
      },
    ]),
  ) as T;
}

export interface GatheredCashBack {
  /** From purchases since the day counting began. */
  earned: MinorUnits;
  /** Taken out since then. */
  redeemed: MinorUnits;
  left: MinorUnits;
  since: LocalDate;
}

/** What has come together on one card. */
export function gatheredCashBack(
  accountId: Id,
  card: CardRewards,
  estimates: ReadonlyMap<Id, MinorUnits>,
  transactions: readonly Transaction[],
  moneyBack: readonly MoneyBack[],
): GatheredCashBack {
  const taken = new Set(
    moneyBack
      .filter((m) => m.purchaseId === null && ACTIVE_MONEY_BACK_STATUSES.includes(m.status))
      .map((m) => m.creditId),
  );
  let earned = 0;
  let redeemed = 0;
  for (const t of transactions) {
    if (t.accountId !== accountId || t.splitParentId !== null) continue;
    earned += estimates.get(t.id) ?? 0;
    if (taken.has(t.id) && t.date >= card.since) redeemed += t.amount;
  }
  return { earned, redeemed, left: earned - redeemed, since: card.since };
}
