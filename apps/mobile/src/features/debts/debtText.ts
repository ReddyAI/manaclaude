import {
  daysBetween,
  formatComingDate,
  formatMoney,
  type CurrencyCode,
  type LocalDate,
  type MinorUnits,
} from '@manaclaude/shared';
import type { Debt, OpenDebt } from '../../data/debts';

const money = (amount: MinorUnits, currency: CurrencyCode) => formatMoney(amount, currency);

/** "24.99%", with no more decimals than it has. */
export const rateText = (rate: number): string => `${+rate.toFixed(2)}%`;

/** How a due date stands: "Nov 27", "Nov 27, paid", "Nov 2, no payment yet". */
export function dueText({ due, facts }: Pick<Debt, 'due' | 'facts'>, today: LocalDate) {
  if (!due) return facts.due && formatComingDate(facts.due, today);
  const date = formatComingDate(due.date, today);
  if (due.state === 'coming') return date;
  return due.state === 'paid' ? `${date}, paid` : `${date}, no payment yet`;
}

/** What a payment has to come to, as a line of its own. */
export function toPayText({ account, terms, due }: OpenDebt): string {
  const { least, statementLeft } = due;
  const say = (amount: MinorUnits) => money(amount, account.currency);
  if (account.type !== 'credit_card')
    return least ? `${say(least)} this month.` : 'No payment has come in for it yet.';
  if (terms.paidInFull)
    return statementLeft === null
      ? 'Pay the whole statement and there is no interest.'
      : `${say(statementLeft)} pays the whole statement, so there is no interest.`;
  if (least && statementLeft !== null)
    return `At least ${say(least)}, or ${say(statementLeft)} to pay no interest.`;
  if (least) return `At least ${say(least)}.`;
  if (statementLeft !== null) return `${say(statementLeft)} pays the whole statement.`;
  return 'No payment has come in for it yet.';
}

/** "today", "tomorrow", "on Nov 27". */
export function dayWords(date: LocalDate, today: LocalDate): string {
  const days = daysBetween(today, date);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `on ${formatComingDate(date, today)}`;
}
