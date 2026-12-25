import { useMemo, useState } from 'react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
  addMonthsToMonth,
  formatMonth,
  formatMonthShort,
  monthOf,
  type Id,
  type YearMonth,
} from '@manaclaude/shared';
import { IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { BarChart } from '../../design/components/charts/Charts';
import { ChipRow } from '../../design/components/ChipRow';
import { Columns, splitEvenly, useWide } from '../../design/components/Columns';
import { Chip, Dot, ProgressBar, SegmentedControl } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { ShareRow } from '../../design/components/ShareRow';
import { Text } from '../../design/components/Text';
import { transactionsWithoutRate } from '../../data/metrics';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { CurrencyChip } from '../currency/CurrencyChip';
import { skippedTransactionsText } from '../currency/missingRates';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { goTo } from '../../navigation/navigate';
import { breakdownByGroup, buildCashFlow, flowData } from './cashFlow';
import { CashFlowChart } from './CashFlowChart';
import { PERIOD_PRESETS, resolvePeriod, type PeriodPreset } from './period';

/** "12.5%" with one decimal under 10%, whole numbers above. */
export function formatShare(share: number | null): string {
  if (share === null) return '';
  const pct = share * 100;
  const shown = Math.abs(pct) < 10 ? Math.round(pct * 10) / 10 : Math.round(pct);
  return `${shown}%`;
}

type Side = 'spending' | 'income';

/**
 * Cash flow: what was saved in a period and how much came in and went out, a
 * flow chart from income sources to spending groups and savings, income
 * against spending per month (tap a month to open it), and each group with
 * its categories. Tapping a category lists the transactions behind it.
 */
export function CashFlowScreen() {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const { theme } = useUnistyles();
  const wide = useWide();
  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const thisMonth = monthOf(today);
  const [custom, setCustom] = useState<{ from: YearMonth; to: YearMonth }>({
    from: addMonthsToMonth(thisMonth, -5),
    to: thisMonth,
  });
  const [side, setSide] = useState<Side>('spending');

  const period = useMemo(() => resolvePeriod(preset, today, custom), [preset, today, custom]);
  const report = useMemo(
    () => buildCashFlow(data, lookups.treatment, { ...period, currency }),
    [data, lookups, period, currency],
  );
  const spendingGroups = useMemo(
    () =>
      breakdownByGroup(
        report.spendingByCategory,
        report.spending,
        lookups.categoriesById,
        data.categoryGroups,
      ),
    [report, lookups, data.categoryGroups],
  );
  const incomeGroups = useMemo(
    () =>
      breakdownByGroup(
        report.incomeByCategory,
        report.income,
        lookups.categoriesById,
        data.categoryGroups,
      ),
    [report, lookups, data.categoryGroups],
  );
  const flow = useMemo(
    () => flowData(report.incomeByCategory, spendingGroups, lookups.categoriesById, wide ? 7 : 5),
    [report, spendingGroups, lookups, wide],
  );
  const noRate = useMemo(
    () =>
      skippedTransactionsText(
        transactionsWithoutRate(data, lookups.treatment, period.from, period.to, currency),
        currency,
      ),
    [data, lookups, period, currency],
  );

  const empty = report.counted === 0;
  const groups = side === 'spending' ? spendingGroups : incomeGroups;
  const shiftCustom = (end: 'from' | 'to', by: number) =>
    setCustom((c) => {
      const next = { ...c, [end]: addMonthsToMonth(c[end], by) };
      if (next.to > thisMonth) next.to = thisMonth;
      if (next.from > next.to) next.from = next.to;
      return next;
    });
  const openMonth = (month: YearMonth) => {
    setCustom({ from: month, to: month });
    setPreset('custom');
  };
  const openCategory = (categoryId: Id) =>
    goTo(
      `/reports/transactions?category=${encodeURIComponent(categoryId)}&side=${side}` +
        `&from=${period.from}&to=${period.to}`,
    );
  const most = Math.max(1, report.income, report.spending);

  const chart = (
    <Section title="Where it came from and went" padded>
      <CashFlowChart
        flow={flow}
        currency={currency}
        middleLabel={report.income >= report.spending ? 'Income' : 'Spent'}
        testID="cash-flow-chart"
      />
    </Section>
  );
  const byMonth =
    period.months.length > 1 ? (
      <Section
        title="By month"
        trailing={
          <HStack gap="md" testID="cash-flow-months">
            {(
              [
                ['Income', theme.colors.income],
                ['Spending', theme.colors.spending],
              ] as const
            ).map(([label, color]) => (
              <HStack key={label} gap="xs">
                <Dot color={color} />
                <Text variant="caption" tone="muted">
                  {label}
                </Text>
              </HStack>
            ))}
          </HStack>
        }
        padded
      >
        <BarChart
          data={report.months.map((m) => ({
            label:
              period.months.length > 12
                ? `${formatMonthShort(m.month)} ${m.month.slice(2, 4)}`
                : formatMonthShort(m.month),
            value: Math.max(0, m.income),
            value2: Math.max(0, m.spending),
          }))}
          role="income"
          role2="spending"
          onSelect={(i) => {
            const m = report.months[i];
            if (m) openMonth(m.month);
          }}
          accessibilityLabel="Income and spending per month"
          testID="cash-flow-bars"
        />
      </Section>
    ) : null;
  const sections = groups.map((g) => ({
    // Rows plus the title: how tall the group is, to even out two columns.
    weight: g.categories.length + 1,
    node: (
      <Section
        key={g.groupId}
        title={g.name}
        note={formatShare(g.share)}
        trailing={<MoneyText amount={g.amount} currency={currency} format={{ cents: 'never' }} />}
        testID={`group-${g.groupId}`}
      >
        {g.categories.map((c) => (
          <ShareRow
            key={c.categoryId}
            icon={c.icon}
            color={c.color}
            name={c.name}
            amount={<MoneyText amount={c.amount} currency={currency} format={{ cents: 'never' }} />}
            share={c.share}
            note={
              c.share === null
                ? undefined
                : `${formatShare(c.share)} of ${side === 'spending' ? 'spending' : 'income'}`
            }
            onPress={() => openCategory(c.categoryId)}
            accessibilityLabel={`${c.name}, see transactions`}
            testID={`category-${c.categoryId}`}
          />
        ))}
      </Section>
    ),
  }));
  // One column on a phone keeps the groups biggest first.
  const [left, right] = wide ? splitEvenly(sections) : [sections.map((x) => x.node), null];

  return (
    <Screen
      title="Cash flow"
      // The sidebar lists this page, so there is nothing to go back to on a wide screen.
      back={wide ? undefined : '/'}
      actions={<CurrencyChip />}
      testID="screen-cash-flow"
    >
      <ChipRow accessibilityLabel="Period">
        {PERIOD_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={p.label}
            selected={preset === p.value}
            onPress={() => setPreset(p.value)}
            testID={`period-${p.value}`}
          />
        ))}
      </ChipRow>
      {preset === 'custom' ? (
        <Card padding="sm">
          <HStack gap="lg" wrap justify="center">
            {(['from', 'to'] as const).map((end) => (
              <HStack key={end} gap="xs">
                <Text variant="label" tone="muted">
                  {end === 'from' ? 'From' : 'To'}
                </Text>
                <IconButton
                  icon="chevron-left"
                  size="sm"
                  accessibilityLabel={`${end === 'from' ? 'Start' : 'End'} month earlier`}
                  onPress={() => shiftCustom(end, -1)}
                  testID={`custom-${end}-earlier`}
                />
                <Text variant="bodyStrong" testID={`custom-${end}`}>
                  {formatMonth(custom[end])}
                </Text>
                <IconButton
                  icon="chevron-right"
                  size="sm"
                  accessibilityLabel={`${end === 'from' ? 'Start' : 'End'} month later`}
                  disabled={custom[end] >= thisMonth}
                  onPress={() => shiftCustom(end, 1)}
                  testID={`custom-${end}-later`}
                />
              </HStack>
            ))}
          </HStack>
        </Card>
      ) : null}

      <Hero
        label={report.net < 0 ? 'Spent more than came in' : 'Saved'}
        trailing={
          <Text variant="label" tone="muted" numeric>
            {period.label}
          </Text>
        }
        caption={
          <>
            <SavedShare rate={report.savingsRate} />
            {noRate ? (
              <Text variant="caption" tone="muted" testID="cash-flow-no-rate">
                {noRate}
              </Text>
            ) : null}
          </>
        }
        footer={
          empty ? undefined : (
            <VStack gap="md">
              {(
                [
                  ['Income', report.income, theme.colors.income, 'cash-flow-income'],
                  ['Spending', report.spending, theme.colors.spending, 'cash-flow-spending'],
                ] as const
              ).map(([label, amount, color, testID]) => (
                <VStack key={label} gap="xs">
                  <HStack justify="space-between">
                    <Text variant="label" tone="muted">
                      {label}
                    </Text>
                    <MoneyText
                      amount={amount}
                      currency={currency}
                      format={{ cents: 'never' }}
                      testID={testID}
                    />
                  </HStack>
                  <ProgressBar
                    value={Math.max(0, amount) / most}
                    color={color}
                    accessibilityLabel={`${label}, against the larger of the two`}
                  />
                </VStack>
              ))}
            </VStack>
          )
        }
      >
        <MoneyText
          amount={Math.abs(report.net)}
          currency={currency}
          size="hero"
          format={{ cents: 'never' }}
          testID="cash-flow-net"
        />
      </Hero>

      {empty ? (
        <EmptyState
          icon="chart-line"
          title="No income or spending in this period"
          message="Pick a longer period, or add transactions with a sync, an import or a cash entry."
          testID="cash-flow-empty"
        />
      ) : (
        <>
          {byMonth ? <Columns main={chart} side={byMonth} /> : chart}
          <SegmentedControl
            accessibilityLabel="Breakdown of"
            value={side}
            onChange={setSide}
            options={[
              { value: 'spending', label: 'Spending' },
              { value: 'income', label: 'Income' },
            ]}
          />
          {groups.length === 0 ? (
            <Text
              variant="body"
              tone="muted"
              align="center"
              style={styles.none}
              testID="cash-flow-no-breakdown"
            >
              {side === 'spending' ? 'No spending in this period.' : 'No income in this period.'}
            </Text>
          ) : (
            <Columns even main={left} side={right} />
          )}
        </>
      )}
    </Screen>
  );
}

/** How much of the income was kept, or how far spending went past it. */
function SavedShare({ rate }: { rate: number | null }) {
  if (rate === null)
    return (
      <Text variant="label" tone="muted">
        No income in this period
      </Text>
    );
  return (
    <HStack gap="xs">
      <Text variant="label" tone={rate < 0 ? 'spending' : 'income'} numeric testID="cash-flow-rate">
        {formatShare(Math.abs(rate))}
      </Text>
      <Text variant="label" tone="muted">
        {rate < 0 ? 'more than your income' : 'of your income'}
      </Text>
    </HStack>
  );
}

const styles = StyleSheet.create((theme) => ({
  none: { padding: theme.space.lg },
}));
