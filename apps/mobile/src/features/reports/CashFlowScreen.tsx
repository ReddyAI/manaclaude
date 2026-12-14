import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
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
import { Chip, SegmentedControl } from '../../design/components/Controls';
import { EmptyState, IconBadge, SectionHeader } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { breakpoints } from '../../design/themes';
import { transactionsWithoutRate } from '../../data/metrics';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { CurrencyChip } from '../currency/CurrencyChip';
import { skippedTransactionsText } from '../currency/missingRates';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { BackAction } from '../planning/BackAction';
import { goTo } from '../planning/navigate';
import { breakdownByGroup, buildCashFlow, flowData, type BreakdownGroup } from './cashFlow';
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
 * Cash flow (Monarch's Reports): income and spending for a period, a flow
 * chart from income sources to spending groups and savings, income against
 * spending per month, and a breakdown by group and category. Tapping a
 * category lists the transactions behind its amount.
 */
export function CashFlowScreen() {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const { width } = useWindowDimensions();
  const wide = width >= breakpoints.md;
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
  const money = (amount: number) => (
    <MoneyText amount={amount} currency={currency} format={{ cents: 'never' }} />
  );
  const groups = side === 'spending' ? spendingGroups : incomeGroups;
  const shiftCustom = (end: 'from' | 'to', by: number) =>
    setCustom((c) => {
      const next = { ...c, [end]: addMonthsToMonth(c[end], by) };
      if (next.to > thisMonth) next.to = thisMonth;
      if (next.from > next.to) next.from = next.to;
      return next;
    });
  const openCategory = (categoryId: Id) =>
    goTo(
      `/reports/transactions?category=${encodeURIComponent(categoryId)}&side=${side}` +
        `&from=${period.from}&to=${period.to}`,
    );

  return (
    <Screen
      title="Cash flow"
      subtitle={period.label}
      actions={
        <HStack gap="xs">
          <BackAction fallback="/" />
          <CurrencyChip />
        </HStack>
      }
      testID="screen-cash-flow"
    >
      <HStack gap="xs" wrap>
        {PERIOD_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={p.label}
            selected={preset === p.value}
            onPress={() => setPreset(p.value)}
            testID={`period-${p.value}`}
          />
        ))}
      </HStack>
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

      <View style={styles.stats}>
        <Card style={styles.stat}>
          <VStack gap="xxs">
            <Text variant="label" tone="muted">
              Income
            </Text>
            <MoneyText
              amount={report.income}
              currency={currency}
              size="large"
              tone="income"
              format={{ cents: 'never' }}
              testID="cash-flow-income"
            />
          </VStack>
        </Card>
        <Card style={styles.stat}>
          <VStack gap="xxs">
            <Text variant="label" tone="muted">
              Spending
            </Text>
            <MoneyText
              amount={report.spending}
              currency={currency}
              size="large"
              format={{ cents: 'never' }}
              testID="cash-flow-spending"
            />
          </VStack>
        </Card>
        <Card style={styles.stat}>
          <VStack gap="xxs">
            <Text variant="label" tone="muted">
              Net savings
            </Text>
            <MoneyText
              amount={report.net}
              currency={currency}
              size="large"
              colorize="signed"
              format={{ cents: 'never', sign: 'always' }}
              testID="cash-flow-net"
            />
          </VStack>
        </Card>
        <Card style={styles.stat}>
          <VStack gap="xxs">
            <Text variant="label" tone="muted">
              Savings rate
            </Text>
            <Text
              variant="amountLarge"
              numeric
              tone={report.savingsRate !== null && report.savingsRate < 0 ? 'danger' : 'default'}
              testID="cash-flow-rate"
            >
              {report.savingsRate === null ? 'None' : formatShare(report.savingsRate)}
            </Text>
          </VStack>
        </Card>
      </View>
      {noRate ? (
        <Text variant="caption" tone="muted" testID="cash-flow-no-rate">
          {noRate}
        </Text>
      ) : null}

      {empty ? (
        <EmptyState
          icon="chart-line"
          title="No income or spending in this period"
          message="Pick a longer period, or add transactions with a sync, an import or a cash entry."
          testID="cash-flow-empty"
        />
      ) : (
        <>
          <Card>
            <VStack gap="sm">
              <Text variant="label" tone="muted">
                Where your money came from and went
              </Text>
              <CashFlowChart
                flow={flow}
                currency={currency}
                middleLabel={report.income >= report.spending ? 'Income' : 'Spent'}
                testID="cash-flow-chart"
              />
            </VStack>
          </Card>

          {period.months.length > 1 ? (
            <Card>
              <VStack gap="sm">
                <Text variant="label" tone="muted">
                  By month
                </Text>
                <BarChart
                  data={report.months.map((m) => ({
                    label:
                      period.months.length > 12
                        ? `${formatMonthShort(m.month)} ${m.month.slice(2, 4)}`
                        : formatMonthShort(m.month),
                    value: Math.max(0, m.spending),
                    value2: Math.max(0, m.income),
                  }))}
                  role="spending"
                  role2="income"
                  accessibilityLabel="Income and spending per month"
                />
                <HStack gap="lg" testID="cash-flow-months">
                  <HStack gap="xs">
                    <View style={styles.legend('spending')} />
                    <Text variant="caption" tone="muted">
                      Spending
                    </Text>
                  </HStack>
                  <HStack gap="xs">
                    <View style={styles.legend('income')} />
                    <Text variant="caption" tone="muted">
                      Income
                    </Text>
                  </HStack>
                </HStack>
              </VStack>
            </Card>
          ) : null}

          <View>
            <SectionHeader title="Breakdown" />
            <VStack gap="sm">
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
                <Card>
                  <Text variant="body" tone="muted" testID="cash-flow-no-breakdown">
                    {side === 'spending'
                      ? 'No spending in this period.'
                      : 'No income in this period.'}
                  </Text>
                </Card>
              ) : (
                <Card padding="none">
                  {groups.map((g) => (
                    <GroupRows
                      key={g.groupId}
                      group={g}
                      side={side}
                      money={money}
                      onOpen={openCategory}
                    />
                  ))}
                </Card>
              )}
            </VStack>
          </View>
        </>
      )}
    </Screen>
  );
}

function GroupRows({
  group,
  side,
  money,
  onOpen,
}: {
  group: BreakdownGroup;
  side: Side;
  money: (amount: number) => ReactNode;
  onOpen: (categoryId: Id) => void;
}) {
  const of = side === 'spending' ? 'of spending' : 'of income';
  return (
    <Fragment>
      <View style={styles.groupHeader} testID={`group-${group.groupId}`}>
        <Text variant="bodyStrong" style={styles.groupName} numberOfLines={1}>
          {group.name}
        </Text>
        <Text variant="caption" tone="muted">
          {formatShare(group.share)}
        </Text>
        {money(group.amount)}
      </View>
      {group.categories.map((c) => (
        <ListRow
          key={c.categoryId}
          title={c.name}
          subtitle={c.share === null ? undefined : `${formatShare(c.share)} ${of}`}
          leading={<IconBadge icon={c.icon} color={c.color} size="sm" />}
          trailing={money(c.amount)}
          showChevron
          onPress={() => onOpen(c.categoryId)}
          accessibilityLabel={`${c.name}, see transactions`}
          testID={`category-${c.categoryId}`}
        />
      ))}
    </Fragment>
  );
}

const styles = StyleSheet.create((theme) => ({
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.md },
  stat: { flexGrow: 1, flexBasis: { xs: '40%', md: '20%' } },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.md,
    paddingBottom: theme.space.xs,
    backgroundColor: theme.colors.surfaceSunken,
  },
  groupName: { flex: 1 },
  legend: (role: 'income' | 'spending') => ({
    width: theme.space.md,
    height: theme.size.focusRing,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors[role],
  }),
}));
