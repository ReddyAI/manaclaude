import { useMemo } from 'react';
import { classifyAccountType, type AccountType, type MinorUnits } from '@manaclaude/shared';
import { useUnistyles } from 'react-native-unistyles';
import { StackedBar } from '../../design/components/charts/Charts';
import { Dot } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { currentNetWorth, netWorthByType } from '../../data/metrics';
import { useFinance } from '../../data/store';
import { ACCOUNT_COLOR, ACCOUNT_TYPE_LABEL } from '../accounts/accountTypes';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';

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

export function OwnOrOwe({ side }: { side: 'own' | 'owe' }) {
  const { theme } = useUnistyles();
  const m = useOwnAndOwe();
  const parts: [AccountType, MinorUnits][] = m[side];
  const total = side === 'own' ? m.assets : m.liabilities;
  if (parts.length === 0) return null;
  const color = (t: AccountType) => theme.colors.category[ACCOUNT_COLOR[t]];
  return (
    <Section
      title={side === 'own' ? 'What you own' : 'What you owe'}
      trailing={<MoneyText amount={total} currency={m.currency} format={{ cents: 'never' }} />}
      padded
      testID={`networth-${side}`}
    >
      <VStack gap="md">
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
