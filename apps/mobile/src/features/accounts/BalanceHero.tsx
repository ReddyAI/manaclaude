import { useState } from 'react';
import { classifyAccountType, formatShortDate, type Account } from '@manaclaude/shared';
import { LineChart } from '../../design/components/charts/Charts';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Text } from '../../design/components/Text';
import { accountHistory } from '../../data/metrics';
import { isBalanceUnknown } from '../../data/manualBalance';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { Amount } from '../currency/Amount';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';

/** An account's balance and how it got there. Dragging along the chart reads any day. */
export function BalanceHero({ account }: { account: Account }) {
  const data = useFinance();
  const today = useToday();
  const display = useMoneyDisplay();
  const [scrub, setScrub] = useState<number | null>(null);
  const debt = classifyAccountType(account.type) === 'liability';
  const label = debt ? 'Owed' : 'Balance';

  if (isBalanceUnknown(account))
    return (
      <Hero
        label={label}
        caption="No balance has been entered for this account, so it is kept out of net worth. Imported rows do not change that."
      >
        <Text variant="title" testID="account-balance-unknown">
          Unknown
        </Text>
      </Hero>
    );

  const history = accountHistory(data, account);
  const first = history[0];
  const point = scrub === null ? undefined : history[scrub];
  const shown = point?.value ?? account.balance;
  // In the currency the balance above it is shown in.
  const change = display.present(first ? shown - first.value : 0, account.currency).main;
  return (
    <Hero
      label={point ? `${label} on ${formatShortDate(point.date, today)}` : label}
      caption={
        first && history.length >= 2 ? (
          <HStack gap="xs">
            <MoneyText
              amount={change.amount}
              currency={change.currency}
              size="small"
              // More owed is not good news, so a debt's change has no colour.
              colorize={debt ? 'none' : 'signed'}
              format={{ cents: 'never', sign: 'always' }}
              testID="account-change"
            />
            <Text variant="label" tone="muted">
              {`since ${formatShortDate(first.date, today)}`}
            </Text>
          </HStack>
        ) : undefined
      }
      footer={
        history.length >= 2 ? (
          <LineChart
            values={history.map((p) => p.value)}
            role="netWorth"
            height="small"
            onScrub={setScrub}
            accessibilityLabel={`${account.name} balance history`}
            testID="account-chart"
          />
        ) : undefined
      }
    >
      <Amount
        amount={shown}
        currency={account.currency}
        size="hero"
        align="left"
        testID="account-balance"
      />
    </Hero>
  );
}
