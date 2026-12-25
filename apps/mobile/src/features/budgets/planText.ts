import {
  formatMoney,
  formatMonth,
  formatShortDate,
  type LocalDate,
  type MinorUnits,
  type MonthPlan,
  type PlanBill,
  type YearMonth,
} from '@manaclaude/shared';
import { FREQUENCY_LABEL } from '../recurring/recurringEdit';

/** What the spending plan says under each of its lines. */

export const monthName = (month: YearMonth): string => formatMonth(month).split(' ')[0]!;

const moneyIn = (plan: MonthPlan) => (v: MinorUnits) =>
  formatMoney(v, plan.currency, { cents: 'never' });

/** Where the income comes from. */
export function incomeNote(plan: MonthPlan, now: YearMonth): string {
  const money = moneyIn(plan);
  const { month, received, payToCome } = plan;
  if (plan.incomeSetIn === month)
    return month > now
      ? 'You set this'
      : `You set this. ${money(received)} came in${month === now ? ' so far' : ''}.`;
  if (plan.incomeSetIn) return `As you set for ${monthName(plan.incomeSetIn)}`;
  if (month < now) return 'What came in';
  if (!plan.hasPay)
    return month === now
      ? 'What came in so far. Tap to say what you expect.'
      : 'No regular pay is known. Tap to say what you expect.';
  if (payToCome === 0) return 'All of it is in';
  if (received === 0) return 'Pay that is due';
  return `${money(received)} in, ${money(payToCome)} of pay to come`;
}

export function billsNote(plan: MonthPlan, now: YearMonth): string {
  const money = moneyIn(plan);
  const { bills, billsPaid, billsToCome, month } = plan;
  if (bills === 0) return month > now ? 'None due' : 'None';
  if (billsToCome === 0) return month < now ? 'Paid' : 'All paid';
  if (billsPaid === 0) return 'Still to come';
  return `${money(billsPaid)} paid, ${money(billsToCome)} to come`;
}

export function setAsideNote(plan: MonthPlan): string {
  const rare = plan.billList.filter((b) => b.rare);
  return rare.length === 1
    ? `A month's share of ${rare[0]!.item.name}`
    : `A month's share of ${rare.length} bills that come less often`;
}

/** Days of one month: "Dec 3", "Dec 3 and 17", "Dec 3, 10 and 17". */
function days(dates: readonly LocalDate[]): string {
  const [first, ...rest] = dates;
  const words = [formatShortDate(first!, first), ...rest.map((d) => String(Number(d.slice(8))))];
  return words.length === 1
    ? words[0]!
    : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]!}`;
}

/** When a bill went out or will: "Paid Dec 3, due Dec 17". */
export function billWhen({ item, paidOn, dueOn, rare }: PlanBill, today: LocalDate): string {
  const late = dueOn.filter((d) => d < today);
  const coming = dueOn.filter((d) => d >= today);
  const parts = [
    rare ? `${FREQUENCY_LABEL[item.frequency].toLowerCase()}, a month's share` : null,
    paidOn.length > 0 ? `paid ${days(paidOn)}` : null,
    late.length > 0 ? `was due ${days(late)}` : null,
    coming.length > 0 ? `due ${days(coming)}` : null,
  ].filter((part) => part !== null);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
