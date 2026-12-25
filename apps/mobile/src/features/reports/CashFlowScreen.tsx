import { useMemo, useState } from 'react';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
  addMonthsToMonth,
  formatMoney,
  formatMonth,
  formatMonthShort,
  monthOf,
  type Id,
  type YearMonth,
} from '@manaclaude/shared';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { BarChart } from '../../design/components/charts/Charts';
import { Treemap, type TreemapItem } from '../../design/components/charts/Treemap';
import { ChipRow } from '../../design/components/ChipRow';
import { Columns, splitEvenly, useWide } from '../../design/components/Columns';
import { Chip, Dot, ProgressBar, SegmentedControl } from '../../design/components/Controls';
import { Avatar, EmptyState } from '../../design/components/Decor';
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
import { filterPath } from '../transactions/filters';
import { partsBy, type Part, type PartBy } from './breakdown';
import { breakdownByGroup, buildCashFlow, flowData } from './cashFlow';
import { CashFlowChart } from './CashFlowChart';
import { categoryPath, type Side } from './category';
import { countedTransactions, firstMonth } from './counted';
import { changeText, formatShare } from './format';
import { periodBefore, PERIOD_PRESETS, resolvePeriod, type PeriodPreset } from './period';

type By = 'category' | PartBy;

const BY: readonly { value: By; label: string }[] = [
  { value: 'category', label: 'Category' },
  { value: 'shop', label: 'Shop' },
  { value: 'account', label: 'Account' },
  { value: 'tag', label: 'Tag' },
];

/** Blocks in the chart: the biggest parts, and one for all the others. */
const BLOCKS = 12;
/** Shops and the like listed before "Show all". */
const LISTED = 12;

/**
 * Cash flow: what was saved in a period and how much came in and went out, a
 * flow chart from income sources to spending groups and savings, income
 * against spending per month (tap a month to open it), and what either side
 * was made of: by category, shop, account or tag, against the period before.
 * Tapping a part opens what is behind it.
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
  const [by, setBy] = useState<By>('category');
  const [all, setAll] = useState(false);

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
  const before = useMemo(() => periodBefore(preset, period, today), [preset, period, today]);
  const oldest = useMemo(() => firstMonth(data.transactions), [data.transactions]);
  /** Against a time the history doesn't reach, everything would look new. */
  const compared = oldest !== null && oldest <= monthOf(before.from);
  const earlier = useMemo(
    () =>
      compared ? buildCashFlow(data, lookups.treatment, { ...before, months: [], currency }) : null,
    [data, lookups, before, currency, compared],
  );
  const parts = useMemo(() => {
    if (by === 'category') return [];
    const within = (p: { from: string; to: string }) =>
      countedTransactions(data, lookups.treatment, { from: p.from, to: p.to, currency });
    return partsBy(by, side, within(period), compared ? within(before) : null, lookups, data.tags);
  }, [by, side, data, lookups, period, before, compared, currency]);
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
      categoryPath(
        categoryId,
        period.months.length === 1
          ? { side, month: period.months[0] }
          : { side, from: period.from, to: period.to },
      ),
    );
  const openPart = (p: Part) =>
    goTo(
      filterPath(
        {
          ...p.filter,
          // Leaves out transfers and the like, so the list adds up to the number here.
          flags: [side],
          from: period.from,
          to: period.to,
        },
        p.name,
      ),
    );
  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });
  const noteOf = (share: number | null, amount: number, previous: number | null) =>
    [
      amount < 0
        ? 'Came back'
        : share === null
          ? undefined
          : `${formatShare(share)} of ${side === 'spending' ? 'spending' : 'income'}`,
      previous === null || amount < 0 ? undefined : changeText(amount, previous, currency),
    ]
      .filter(Boolean)
      .join(' · ') || undefined;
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
            note={noteOf(
              c.share,
              c.amount,
              earlier &&
                ((side === 'spending' ? earlier.spendingByCategory : earlier.incomeByCategory)[
                  c.categoryId
                ] ??
                  0),
            )}
            onPress={() => openCategory(c.categoryId)}
            accessibilityLabel={`${c.name}, open`}
            testID={`category-${c.categoryId}`}
          />
        ))}
      </Section>
    ),
  }));
  // One column on a phone keeps the groups biggest first.
  const [left, right] = wide ? splitEvenly(sections) : [sections.map((x) => x.node), null];

  const blocks: TreemapItem[] =
    by === 'category'
      ? groups
          .flatMap((g) => g.categories)
          .sort((a, b) => b.amount - a.amount)
          .map((c) => ({
            key: c.categoryId,
            label: c.name,
            value: c.amount,
            amount: money(c.amount),
            color: c.color,
            onPress: () => openCategory(c.categoryId),
          }))
      : parts
          // What has no tag says nothing in a chart of tags.
          .filter((p) => by !== 'tag' || p.filter.tagIds)
          .map((p) => ({
            key: p.key,
            label: p.name,
            value: p.amount,
            amount: money(p.amount),
            color: p.color,
            onPress: () => openPart(p),
          }));
  const positive = blocks.filter((b) => b.value > 0);
  const kept = positive.length > BLOCKS ? positive.slice(0, BLOCKS - 1) : positive;
  const others = positive.slice(kept.length);
  const otherSum = others.reduce((s, b) => s + b.value, 0);
  const shownBlocks: TreemapItem[] =
    others.length === 0
      ? kept
      : [
          ...kept,
          {
            key: 'other',
            label: `${others.length} others`,
            value: otherSum,
            amount: money(otherSum),
            color: 'c12',
          },
        ];
  const byName = BY.find((b) => b.value === by)!.label.toLowerCase();
  const picture =
    shownBlocks.length > 2 ? (
      <Section
        title={`${side === 'spending' ? 'Spending' : 'Income'} by ${byName}`}
        padded
        testID="report-blocks-card"
      >
        <Treemap
          items={shownBlocks}
          accessibilityLabel={`${side === 'spending' ? 'Spending' : 'Income'} by ${byName}, as blocks`}
          testID="report-blocks"
        />
      </Section>
    ) : null;
  const listed = all ? parts : parts.slice(0, LISTED);
  const partList =
    by === 'category' || parts.length === 0 ? null : (
      <Section testID={`report-by-${by}`}>
        {listed.map((p) => (
          <ShareRow
            key={p.key}
            icon={p.icon}
            leading={
              by === 'account' ? (
                <Avatar
                  label={lookups.accountsById.get(p.key)?.institutionName ?? p.name}
                  color={p.color}
                />
              ) : undefined
            }
            color={p.color}
            name={p.name}
            amount={<MoneyText amount={p.amount} currency={currency} format={{ cents: 'never' }} />}
            share={p.share}
            note={noteOf(p.share, p.amount, p.previous)}
            onPress={Object.keys(p.filter).length > 0 ? () => openPart(p) : undefined}
            accessibilityLabel={`${p.name}, see transactions`}
            testID={`part-${p.key}`}
          />
        ))}
        {parts.length > LISTED ? (
          <Button
            label={all ? 'Show fewer' : `Show all ${parts.length}`}
            size="sm"
            variant="ghost"
            onPress={() => setAll(!all)}
            testID="report-show-all"
          />
        ) : null}
      </Section>
    );
  const nothing = by === 'category' ? groups.length === 0 : parts.length === 0;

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
          <ChipRow accessibilityLabel="Sorted by">
            {BY.map((b) => (
              <Chip
                key={b.value}
                label={b.label}
                selected={by === b.value}
                onPress={() => {
                  setBy(b.value);
                  setAll(false);
                }}
                testID={`report-by-${b.value}-chip`}
              />
            ))}
          </ChipRow>
          {compared && !nothing ? (
            <Text variant="caption" tone="muted" testID="report-compared">
              {`More and less are against ${before.label}`}
            </Text>
          ) : null}
          {nothing ? (
            <Text
              variant="body"
              tone="muted"
              align="center"
              style={styles.none}
              testID="cash-flow-no-breakdown"
            >
              {side === 'spending' ? 'No spending in this period.' : 'No income in this period.'}
            </Text>
          ) : by === 'category' ? (
            <>
              {picture}
              <Columns even main={left} side={right} />
            </>
          ) : (
            <Columns even main={picture} side={partList} />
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
