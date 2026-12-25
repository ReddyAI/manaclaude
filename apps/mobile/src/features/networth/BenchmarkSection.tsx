import { useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import {
  addMonths,
  benchmarkComparison,
  findRate,
  formatShortDate,
  fromMajor,
  monthEnds,
  type Security,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { LineChart } from '../../design/components/charts/Charts';
import { LineKey, type LineKind } from '../../design/components/charts/LineKey';
import { SegmentedControl } from '../../design/components/Controls';
import { VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { DualAmount } from '../currency/Amount';
import { skippedItemsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { benchmarkLeftOut } from './benchmarkNoRate';

type Range = '6M' | '1Y' | '2Y';
const RANGE_MONTHS: Record<Range, number> = { '6M': 6, '1Y': 12, '2Y': 24 };

/**
 * The portfolio against the same money put into the S&P 500 on the same days.
 * Drag along the chart to read both on a day. The range and the day live in
 * here, so neither redraws the rest of the page.
 */
export function BenchmarkSection({ benchmark }: { benchmark: Security }) {
  const data = useFinance();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const [range, setRange] = useState<Range>('1Y');
  const [scrub, setScrub] = useState<number | null>(null);

  const bench = useMemo(() => {
    const symbols = new Map(data.securities.map((s) => [s.id, s.symbol]));
    const from = addMonths(today, -RANGE_MONTHS[range]);
    const dates = monthEnds(
      data.prices
        .filter((p) => p.securityId === benchmark.id && p.date >= from)
        .sort((a, b) => a.date.localeCompare(b.date)),
    ).map((p) => p.date);
    const fx = (cur: string) => (c: string) =>
      c === cur ? 1 : (findRate(data.fxRates, c, cur)?.rate ?? null);
    const result = display.dual((cur) =>
      benchmarkComparison({
        activities: data.activities,
        prices: data.prices,
        benchmarkSecurityId: benchmark.id,
        dates,
        fx: fx(cur),
      }),
    );
    // What the comparison leaves out for want of a rate to the report
    // currency, named by symbol.
    const leftOut = benchmarkLeftOut({
      activities: data.activities,
      prices: data.prices,
      dates,
      fx: fx(currency),
    }).map((x) => ({
      name: symbols.get(x.securityId) ?? x.securityId,
      currency: x.currency,
    }));
    return { ...result, noRate: skippedItemsText(leftOut, currency, 'holdings') };
  }, [
    benchmark.id,
    data.securities,
    data.activities,
    data.prices,
    data.fxRates,
    range,
    today,
    display,
    currency,
  ]);

  const points = bench.main.points;
  const point = scrub === null ? undefined : points[scrub];
  const ahead = bench.main.difference >= 0;
  return (
    <Section
      title="Against the S&P 500"
      caption={point ? formatShortDate(point.date, today) : undefined}
      trailing={
        <Text variant="label" tone={ahead ? 'income' : 'spending'} testID="bench-verdict">
          {ahead ? 'Ahead' : 'Behind'}
        </Text>
      }
      padded
    >
      <VStack gap="md">
        <View style={styles.sides}>
          <Side line="solid" label="Your portfolio">
            {point ? (
              <MoneyText
                amount={fromMajor(point.portfolio, currency)}
                currency={currency}
                format={{ cents: 'never' }}
              />
            ) : (
              <DualAmount
                {...pickDual(display, bench, (b) => fromMajor(b.portfolioGain, currency))}
                colorize="signed"
                align="left"
                format={{ cents: 'never', sign: 'always' }}
                testID="bench-portfolio"
              />
            )}
          </Side>
          <Side line="dashed" label="Same money in the index">
            {point ? (
              <MoneyText
                amount={fromMajor(point.benchmark, currency)}
                currency={currency}
                format={{ cents: 'never' }}
              />
            ) : (
              <DualAmount
                {...pickDual(display, bench, (b) => fromMajor(b.benchmarkGain, currency))}
                colorize="signed"
                align="left"
                format={{ cents: 'never', sign: 'always' }}
                testID="bench-index"
              />
            )}
          </Side>
        </View>
        {points.length > 1 ? (
          <LineChart
            values={points.map((p) => p.portfolio)}
            compare={points.map((p) => p.benchmark)}
            role="netWorth"
            height="small"
            onScrub={setScrub}
            labels={[
              formatShortDate(points[0]!.date, today),
              formatShortDate(points[points.length - 1]!.date, today),
            ]}
            accessibilityLabel="Portfolio value against the same money in the S&P 500"
            testID="bench-chart"
          />
        ) : null}
        <SegmentedControl
          accessibilityLabel="Benchmark range"
          value={range}
          onChange={(r) => {
            setScrub(null);
            setRange(r);
          }}
          options={[
            { value: '6M', label: '6M' },
            { value: '1Y', label: '1Y' },
            { value: '2Y', label: '2Y' },
          ]}
        />
        <Text variant="caption" tone="muted">
          Price changes only, without dividends, for accounts with a trade history.
        </Text>
        {bench.noRate ? (
          <Text variant="caption" tone="muted" testID="bench-no-rate">
            {`Comparison: ${bench.noRate}`}
          </Text>
        ) : null}
      </VStack>
    </Section>
  );
}

/** One side of the comparison, marked with the line it has in the chart. */
function Side({ line, label, children }: { line: LineKind; label: string; children: ReactNode }) {
  return (
    <View style={styles.side}>
      <LineKey line={line} label={label} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  sides: { flexDirection: 'row', gap: theme.space.md },
  side: { flex: 1, gap: theme.space.xxs },
}));
