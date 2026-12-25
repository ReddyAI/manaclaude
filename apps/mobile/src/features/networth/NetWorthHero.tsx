import { useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { formatShortDate } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { LineChart } from '../../design/components/charts/Charts';
import { SegmentedControl } from '../../design/components/Controls';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Text } from '../../design/components/Text';
import { currentNetWorth, netWorthHistory } from '../../data/metrics';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { Amount } from '../currency/Amount';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { inRange, NET_WORTH_RANGES, RANGE_TEXT, type NetWorthRange } from './range';

/**
 * Net worth as one number and one line. Accounts shows it at a glance; the
 * Net worth page adds the range switch and a tall chart. The scrubbed day
 * lives in here, so dragging along the chart redraws only this block.
 */
export function NetWorthHero({
  range = '1Y',
  onRange,
  trailing,
}: {
  range?: NetWorthRange;
  /** Given on the page about net worth: the tall chart with its range switch. */
  onRange?: (range: NetWorthRange) => void;
  /** Right of the label, such as the link to the Net worth page. */
  trailing?: ReactNode;
}) {
  const data = useFinance();
  const today = useToday();
  const currency = useMoneyDisplay().reportCurrency;
  const detail = onRange !== undefined;
  const [scrub, setScrub] = useState<number | null>(null);

  const { now, history } = useMemo(
    () => ({
      now: currentNetWorth(data, currency).netWorth,
      history: inRange(netWorthHistory(data, currency), range, today),
    }),
    [data, currency, range, today],
  );

  const point = scrub === null ? undefined : history[scrub];
  const shown = point?.value ?? now;
  const change = shown - (history[0]?.value ?? shown);

  const ranges = onRange ? (
    <View style={styles.range}>
      <SegmentedControl
        accessibilityLabel="Chart range"
        options={NET_WORTH_RANGES.map((r) => ({ value: r, label: r }))}
        value={range}
        onChange={(r) => {
          setScrub(null);
          onRange(r);
        }}
      />
    </View>
  ) : null;

  return (
    <Hero
      label={point ? formatShortDate(point.date, today) : detail ? 'Today' : 'Net worth'}
      trailing={trailing}
      caption={
        <HStack gap="xs">
          <MoneyText
            amount={change}
            currency={currency}
            size="small"
            colorize="signed"
            format={{ cents: 'never', sign: 'always' }}
          />
          <Text variant="label" tone="muted">
            {history[0] && (point || range === 'All')
              ? `since ${formatShortDate(history[0].date, today)}`
              : range === 'All'
                ? ''
                : RANGE_TEXT[range]}
          </Text>
        </HStack>
      }
      footer={
        history.length >= 2 ? (
          <>
            <LineChart
              values={history.map((p) => p.value)}
              role="netWorth"
              height={detail ? undefined : 'small'}
              onScrub={setScrub}
              labels={
                detail
                  ? [
                      formatShortDate(history[0]!.date, today),
                      formatShortDate(history[history.length - 1]!.date, today),
                    ]
                  : undefined
              }
              accessibilityLabel="Net worth history"
              testID="networth-chart"
            />
            {ranges}
          </>
        ) : (
          <>
            <Text variant="caption" tone="muted" testID="networth-chart-empty">
              No history yet for this range. The chart fills in as your backend records your
              balances each day, or as you import older statements.
            </Text>
            {ranges}
          </>
        )
      }
      testID="networth-hero"
    >
      <Amount
        amount={shown}
        currency={currency}
        size="hero"
        align="left"
        format={{ cents: 'never' }}
        testID="networth-total"
      />
    </Hero>
  );
}

const styles = StyleSheet.create((theme) => ({
  range: { width: '100%', maxWidth: theme.size.touchTarget * 6 },
}));
