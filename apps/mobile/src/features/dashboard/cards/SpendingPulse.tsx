import { memo, useState } from 'react';
import { View } from 'react-native';
import {
  addDays,
  firstDayOfMonth,
  formatMoney,
  formatMonth,
  formatShortDate,
  lastDayOfMonth,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { LineChart, type ChartRole } from '../../../design/components/charts/Charts';
import { Card } from '../../../design/components/Card';
import type { Pace } from '../../../design/components/Controls';
import { Hero } from '../../../design/components/Hero';
import { Icon } from '../../../design/components/Icon';
import { HStack } from '../../../design/components/Layout';
import { Text } from '../../../design/components/Text';
import { spendingPace } from '../../budgets/pace';
import { Amount } from '../../currency/Amount';
import { skippedTransactionsText } from '../../currency/missingRates';
import type { HomeNumbers } from '../useHome';

const PACE_ROLE: Record<Pace, ChartRole> = {
  under: 'income',
  ahead: 'pending',
  over: 'spending',
};

/**
 * This month's spending as one number and one line. The scrubbed day lives in
 * here, so dragging along the chart redraws this block and nothing else on Home.
 *
 * `show="left"` is the top of the widgets layout: what is left of the budgets
 * (what was spent, with no budgets). `show="spent"` is the card in the
 * safe-to-spend layout, which has its own big number.
 */
export const SpendingPulse = memo(function SpendingPulse({
  home,
  show,
}: {
  home: HomeNumbers;
  show: 'left' | 'spent';
}) {
  const { spending, budget, currency, daysLeft } = home;
  const [scrub, setScrub] = useState<number | null>(null);
  const day = scrub ?? spending.cumulative.length - 1;
  const spent = spending.cumulative[day] ?? 0;
  const delta = spent - (spending.lastMonthCumulative[day] ?? 0);
  const first = firstDayOfMonth(spending.month);
  const monthName = formatMonth(spending.month).split(' ')[0];
  const left = show === 'left' && budget.totalBudgeted > 0 && scrub === null;
  const over = left && home.leftToSpend < 0;
  const noRate = skippedTransactionsText(spending.noRate, currency);
  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });

  const label =
    scrub !== null
      ? `Spent by ${formatShortDate(addDays(first, day))}`
      : left
        ? over
          ? `Over budget in ${monthName}`
          : `Left to spend in ${monthName}`
        : `Spent in ${monthName}`;

  const body = (
    <Hero
      label={label}
      caption={
        <View style={styles.captions}>
          {left ? (
            <Text variant="label" tone="muted" numeric>
              {`${money(budget.totalSpent)} of ${money(budget.totalBudgeted)} spent, ${
                daysLeft === 1 ? 'last day' : `${daysLeft} days to go`
              }`}
            </Text>
          ) : null}
          <HStack gap="xs">
            {delta !== 0 ? (
              <View testID="spending-vs-last-month">
                <Icon
                  name={delta < 0 ? 'trending-down' : 'trending-up'}
                  size="xs"
                  tone={delta < 0 ? 'income' : 'pending'}
                />
              </View>
            ) : null}
            <Text variant="caption" tone="muted" testID="spending-delta">
              {delta === 0
                ? 'The same as at this point last month'
                : `${money(Math.abs(delta))} ${delta < 0 ? 'less' : 'more'} than the same point last month`}
            </Text>
          </HStack>
          {noRate ? (
            <Text variant="caption" tone="muted" testID="spending-no-rate">
              {noRate}
            </Text>
          ) : null}
        </View>
      }
      footer={
        <LineChart
          values={spending.cumulative}
          compare={spending.lastMonthCumulative}
          slots={Math.max(spending.daysInMonth, spending.lastMonthCumulative.length)}
          role={PACE_ROLE[spendingPace(spending, budget)]}
          baseline="zero"
          onScrub={setScrub}
          labels={[
            formatShortDate(first),
            'Dashed: last month',
            formatShortDate(lastDayOfMonth(spending.month)),
          ]}
          accessibilityLabel="Cumulative spending this month compared with last month"
          testID="spending-chart"
        />
      }
    >
      <Amount
        amount={left ? Math.abs(home.leftToSpend) : spent}
        currency={currency}
        size={show === 'left' ? 'hero' : 'large'}
        align="left"
        tone={over ? 'danger' : 'default'}
        format={{ cents: 'never' }}
      />
    </Hero>
  );
  return show === 'left' ? body : <Card>{body}</Card>;
});

const styles = StyleSheet.create((theme) => ({
  captions: { gap: theme.space.xxs },
}));
