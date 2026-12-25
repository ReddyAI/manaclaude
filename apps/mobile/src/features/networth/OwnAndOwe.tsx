import { useMemo } from 'react';
import {
  classifyAccountType,
  formatShortDate,
  type ColorSlot,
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
import { useWorth } from '../passes/worth';
import { inRange, RANGE_TEXT, type NetWorthRange } from './range';

interface Part {
  key: string;
  label: string;
  color: ColorSlot;
  value: MinorUnits;
}

/**
 * What net worth is made of: one bar for everything owned and one for
 * everything owed, each split by kind of account, largest first. Gift cards
 * are a part of their own, where Settings counts them.
 */
export function useOwnAndOwe() {
  const data = useFinance();
  const worth = useWorth();
  const currency = useMoneyDisplay().reportCurrency;
  return useMemo(() => {
    const { assets, liabilities, noRate } = currentNetWorth(worth, currency);
    // Only what net worth counts: accounts switched out of it or with an unknown balance are left out.
    const { byType, unknown } = netWorthByType(data, currency);
    const giftCards = assets - currentNetWorth(data, currency).assets;
    const parts = (side: 'asset' | 'liability'): Part[] =>
      [...byType.entries()]
        .filter(([t]) => classifyAccountType(t) === side)
        .map(([t, value]) => ({
          key: t,
          label: ACCOUNT_TYPE_LABEL[t],
          color: ACCOUNT_COLOR[t],
          value,
        }));
    const sorted = (list: Part[]) =>
      list.filter((p) => p.value !== 0).sort((a, b) => b.value - a.value);
    return {
      currency,
      assets,
      liabilities,
      own: sorted([
        ...parts('asset'),
        { key: 'gift_cards', label: 'Gift cards', color: 'c2', value: giftCards },
      ]),
      owe: sorted(parts('liability')),
      unknown,
      noRate,
    };
  }, [data, worth, currency]);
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
  const worth = useWorth();
  const today = useToday();
  const history = useMemo(
    () => (range ? inRange(netWorthHistory(worth, m.currency), range, today) : []),
    [worth, m.currency, range, today],
  );
  const parts = m[side];
  const total = side === 'own' ? m.assets : m.liabilities;
  if (parts.length === 0) return null;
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
          segments={parts.map(({ key, value, color }) => ({
            key,
            value,
            color: theme.colors.category[color],
          }))}
          accessibilityLabel={
            side === 'own' ? 'What you own, by kind of account' : 'What you owe, by kind of account'
          }
        />
        <VStack gap="sm">
          {parts.map(({ key, label, value, color }) => (
            <HStack key={key} gap="sm">
              <Dot color={theme.colors.category[color]} />
              <VStack flex={1}>
                <Text variant="body">{label}</Text>
              </VStack>
              <MoneyText
                amount={value}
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
