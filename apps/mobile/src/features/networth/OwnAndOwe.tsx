import { useMemo } from 'react';
import {
  classifyAccountType,
  formatShortDate,
  type AccountType,
  type MinorUnits,
} from '@manaclaude/shared';
import { useUnistyles } from 'react-native-unistyles';
import { Dot } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { LineChart, StackedBar } from '../../design/components/charts/Charts';
import { currentNetWorth, netWorthByType, netWorthHistory } from '../../data/metrics';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { ACCOUNT_COLOR, ACCOUNT_TYPE_LABEL } from '../accounts/accountTypes';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { inRange, RANGE_TEXT, type NetWorthRange } from './range';

/**
 * What net worth is made of: one bar for everything owned and one for
 * everything owed, each split by kind of account, largest first.
 */
export function useOwnAndOwe() {
  const data = useFinance();
  const currency = useMoneyDisplay().reportCurrency;
  return useMemo(() => {
    const { assets, liabilities } = currentNetWorth(data, currency);
    // Only what net worth counts: accounts switched out of it or with an unknown balance are left out.
    const { byType, unknown, noRate } = netWorthByType(data, currency);
    const parts = (side: 'asset' | 'liability') =>
      [...byType.entries()]
        .filter(([t, v]) => classifyAccountType(t) === side && v !== 0)
        .sort((a, b) => b[1] - a[1]);
    return {
      currency,
      assets,
      liabilities,
      own: parts('asset'),
      owe: parts('liability'),
      unknown,
      noRate,
    };
  }, [data, currency]);
}

export function OwnOrOwe({
  side,
  range,
}: {
  side: 'own' | 'owe';
  /** Adds how it moved over that time, with a line of it. */
  range?: NetWorthRange;
}) {
  const { theme } = useUnistyles();
  const m = useOwnAndOwe();
  const data = useFinance();
  const today = useToday();
  const history = useMemo(
    () => (range ? inRange(netWorthHistory(data, m.currency), range, today) : []),
    [data, m.currency, range, today],
  );
  const parts: [AccountType, MinorUnits][] = m[side];
  const total = side === 'own' ? m.assets : m.liabilities;
  if (parts.length === 0) return null;
  const color = (t: AccountType) => theme.colors.category[ACCOUNT_COLOR[t]];
  const first = history[0];
  const change = first ? total - first[side] : 0;
  return (
    <Section
      title={side === 'own' ? 'What you own' : 'What you owe'}
      trailing={<MoneyText amount={total} currency={m.currency} format={{ cents: 'never' }} />}
      padded
      testID={`networth-${side}`}
    >
      <VStack gap="md">
        {first && history.length > 1 ? (
          <VStack gap="xs">
            <HStack gap="xs">
              <MoneyText
                amount={change}
                currency={m.currency}
                size="small"
                // Owing more is no good news, and owing less is.
                tone={
                  change === 0 ? 'muted' : change > 0 === (side === 'own') ? 'income' : 'spending'
                }
                format={{ cents: 'never', sign: 'always' }}
                testID={`networth-${side}-change`}
              />
              <Text variant="caption" tone="muted">
                {range === 'All' || !range
                  ? `since ${formatShortDate(first.date, today)}`
                  : RANGE_TEXT[range]}
              </Text>
            </HStack>
            <LineChart
              values={history.map((p) => p[side])}
              role={side === 'own' ? 'income' : 'spending'}
              height="small"
              accessibilityLabel={
                side === 'own' ? 'What you own over time' : 'What you owe over time'
              }
              testID={`networth-${side}-chart`}
            />
          </VStack>
        ) : null}
        <StackedBar
          segments={parts.map(([t, v]) => ({ key: t, value: v, color: color(t) }))}
          accessibilityLabel={
            side === 'own' ? 'What you own, by kind of account' : 'What you owe, by kind of account'
          }
        />
        <VStack gap="sm">
          {parts.map(([t, v]) => (
            <HStack key={t} gap="sm">
              <Dot color={color(t)} />
              <VStack flex={1}>
                <Text variant="body">{ACCOUNT_TYPE_LABEL[t]}</Text>
              </VStack>
              <MoneyText
                amount={v}
                currency={m.currency}
                size="small"
                tone="muted"
                format={{ cents: 'never' }}
              />
            </HStack>
          ))}
        </VStack>
      </VStack>
    </Section>
  );
}
