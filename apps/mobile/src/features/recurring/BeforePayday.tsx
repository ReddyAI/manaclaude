import { useMemo } from 'react';
import {
  formatComingDate,
  formatMoney,
  untilPayday,
  type Id,
  type MinorUnits,
} from '@manaclaude/shared';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { useBills } from '../../data/bills';
import { isBalanceUnknown } from '../../data/manualBalance';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { isSpendable } from '../insights/insights';

/**
 * What still goes out before the next pay, and what your bank accounts hold
 * once it has. Bills on a credit card are in the first number only: they leave
 * the bank with the card's own payment.
 */
export function BeforePayday() {
  const { items } = useBills();
  const { accounts } = useFinance();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const facts = useMemo(() => {
    const pay = untilPayday(items, today);
    if (!pay || pay.charges.length === 0) return null;
    const bank = accounts.filter((a) => isSpendable(a) && !a.hidden && !isBalanceUnknown(a));
    const inBank = new Set<Id | null>(bank.map((a) => a.id));
    const sum = (list: { amount: MinorUnits; currency: string }[]) =>
      display.total(list, currency).amount;
    const cost = pay.charges.map(({ item }) => ({
      amount: -item.expectedAmount,
      currency: item.currency,
      accountId: item.accountId,
    }));
    const fromBank = cost.filter((c) => inBank.has(c.accountId));
    const holds = sum(bank.map((a) => ({ amount: a.balance, currency: a.currency })));
    return {
      payday: pay.payday,
      count: cost.length,
      elsewhere: cost.length - fromBank.length,
      due: sum(cost),
      holds: bank.length > 0 ? holds : null,
      left: holds - sum(fromBank),
    };
  }, [items, accounts, today, display, currency]);
  if (!facts) return null;
  const money = (v: MinorUnits) => formatMoney(v, currency, { cents: 'never' });
  const { count, elsewhere, holds, left } = facts;
  const due =
    elsewhere === 0
      ? `${count} due.`
      : `${count} due, ${elsewhere === count ? 'none' : count - elsewhere} of them from your bank accounts.`;
  const bank =
    holds === null
      ? ''
      : ` Those hold ${money(holds)}${elsewhere === count ? '' : ` now, ${money(left)} after`}.`;
  return (
    <Section
      title={`Before payday, ${formatComingDate(facts.payday, today)}`}
      caption={due + bank}
      trailing={
        <MoneyText
          amount={facts.due}
          currency={currency}
          format={{ cents: 'never' }}
          testID="before-payday-due"
        />
      }
      testID="before-payday"
    />
  );
}
