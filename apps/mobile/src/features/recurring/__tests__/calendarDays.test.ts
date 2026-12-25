import {
  billCharges,
  DEFAULT_MONEY_POLICIES,
  type Account,
  type RecurringItem,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { debtsOf, openDebts } from '../../../data/debts';
import { buildLookups } from '../../../data/selectors';
import { calendarDays } from '../calendarDays';

/** All data is invented. Nov 5, 2026 is a Thursday, so its week starts on Nov 1. */
const today = '2026-11-05';
const sample = createSampleData({ today });
const bill: RecurringItem = {
  ...sample.recurring.find((r) => r.id === 'rec_internet')!,
  nextDueDate: '2026-11-07',
  lastDate: '2026-10-07',
};
const debts = (nextPaymentDue: string, patch: Partial<Account> = {}) => {
  const card = sample.accounts.find((a) => a.id === 'acc_card_cashback')!;
  const data = {
    ...sample,
    accounts: [{ ...card, statementBalance: null, statementDate: null, nextPaymentDue, ...patch }],
    transactions: [],
  };
  return openDebts(
    debtsOf(data, buildLookups(data, DEFAULT_MONEY_POLICIES), undefined, today),
    today,
    14,
  );
};
const days = (list: ReturnType<typeof debts>) =>
  calendarDays([bill], billCharges([bill], []), today, 2, list).flatMap((d) =>
    d.entries.map((e) => [d.date, e.key, e.amount, e.paid]),
  );

it('has the bills and the cards to pay on their days', () => {
  expect(days([])).toEqual([['2026-11-07', 'rec_internet-2026-11-07', bill.expectedAmount, false]]);
  expect(days(debts('2026-11-10'))).toEqual([
    ['2026-11-07', 'rec_internet-2026-11-07', bill.expectedAmount, false],
    ['2026-11-10', 'debt-acc_card_cashback', -3_500, false],
  ]);
});

it('leaves out a card due after the weeks it shows, and one with nothing owed', () => {
  // Nov 15 is the Sunday after the second week.
  expect(days(debts('2026-11-15'))).toHaveLength(1);
  expect(days(debts('2026-11-10', { balance: 0 }))).toHaveLength(1);
});
