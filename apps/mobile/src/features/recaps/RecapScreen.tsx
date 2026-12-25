import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  buildRecap,
  formatMoney,
  formatShortDate,
  type Recap,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { BarChart } from '../../design/components/charts/Charts';
import { Columns } from '../../design/components/Columns';
import { Dot } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { PeriodSwitcher } from '../../design/components/PeriodSwitcher';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { ShareRow } from '../../design/components/ShareRow';
import { Text } from '../../design/components/Text';
import { transactionsWithoutRate } from '../../data/metrics';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { skippedTransactionsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { useWorth } from '../passes/worth';
import { goTo } from '../../navigation/navigate';
import { categoryPath } from '../reports/category';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { comparedWith, monthsBack, periodAt, periodLabel, spendingBars } from './periods';
import { RecapSwitch } from './RecapSwitch';

export interface RecapScreenProps {
  kind: Recap['kind'];
  /** The month to open on, when it was opened from a year's chart. */
  month?: string;
}

/**
 * Weekly recap and Month in Review. Text and numbers come from the backend's
 * recap job when it has stored one for the period in this currency; otherwise
 * they are built on the device from the transactions. The bars are the way
 * back in time: tap one to read that week or month.
 */
export function RecapScreen({ kind, month }: RecapScreenProps) {
  const data = useFinance();
  const worth = useWorth();
  const lookups = useLookups();
  const { treatment } = lookups;
  const { theme } = useUnistyles();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const [back, setBack] = useState(() => (month ? monthsBack(month, today) : 0));
  const [open, setOpen] = useState<Transaction | null>(null);
  const period = useMemo(() => periodAt(kind, back, today), [kind, back, today]);

  const recap = useMemo(
    () =>
      display.dual((cur) => {
        const stored = (data.recaps ?? []).find(
          (r) => r.kind === kind && r.periodStart === period.start && r.currency === cur,
        );
        return stored ?? buildRecap(worth, { period, currency: cur, ctx: treatment });
      }),
    [data, worth, display, kind, period, treatment],
  );
  const r = recap.main;
  const bars = useMemo(
    () => spendingBars(data, treatment, { kind, back, today, currency }),
    [data, treatment, kind, back, today, currency],
  );
  const oldest = useMemo(
    () => data.transactions.reduce((min, t) => (t.date < min ? t.date : min), today),
    [data.transactions, today],
  );
  const noRate = useMemo(
    () =>
      skippedTransactionsText(
        transactionsWithoutRate(data, treatment, period.start, period.end, currency),
        currency,
      ),
    [data, treatment, period, currency],
  );

  const weekly = kind === 'weekly';
  const diff = r.spending - r.previousSpending;
  const vs = comparedWith(period);
  const biggest = Math.max(1, ...r.topCategories.map((c) => c.amount));
  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });
  const categoryNote = (amount: number, previous: number) => {
    if (previous <= 0) return weekly ? 'None the week before' : 'None last month';
    const change = amount - previous;
    if (Math.abs(change) < 100) return `No change from ${vs}`;
    return `${money(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than ${vs}`;
  };

  return (
    <Screen
      title={weekly ? 'Weekly recap' : 'Month in review'}
      back="/budgets"
      actions={<CurrencyChip />}
      testID={`screen-recap-${kind}`}
    >
      <RecapSwitch value={weekly ? 'week' : 'month'} />

      <Hero
        label="Spent"
        trailing={
          <PeriodSwitcher
            label={periodLabel(period, today)}
            unit={weekly ? 'week' : 'month'}
            canGoBack={period.start > oldest}
            canGoForward={back > 0}
            onStep={(by) => setBack((b) => b - by)}
            testID="recap-period"
          />
        }
        caption={
          <>
            {diff === 0 ? (
              <Text variant="label" tone="muted" testID="recap-diff">
                {`No change from ${vs}`}
              </Text>
            ) : (
              <HStack gap="xs" wrap testID="recap-diff">
                <MoneyText
                  amount={Math.abs(diff)}
                  currency={currency}
                  size="small"
                  tone={diff > 0 ? 'spending' : 'income'}
                  format={{ cents: 'never' }}
                />
                <Text variant="label" tone="muted">
                  {`${diff > 0 ? 'more' : 'less'} than ${vs}`}
                </Text>
              </HStack>
            )}
            {noRate ? (
              <Text variant="caption" tone="muted" testID="recap-no-rate">
                {noRate}
              </Text>
            ) : null}
          </>
        }
        footer={
          <BarChart
            data={bars}
            role="accent"
            highlightIndex={bars.findIndex((b) => b.back === back)}
            onSelect={(i) => setBack(bars[i]?.back ?? 0)}
            accessibilityLabel={`Spending per ${weekly ? 'week' : 'month'}`}
            testID="recap-bars"
          />
        }
      >
        <DualAmount
          {...pickDual(display, recap, (x) => x.spending)}
          size="hero"
          align="left"
          format={{ cents: 'never' }}
          testID="recap-spending"
        />
      </Hero>

      <Columns
        main={
          <>
            <Section
              title="In short"
              padded
              foot={
                r.source === 'ai'
                  ? 'Written by your AI recap job.'
                  : 'Worked out on this device from your transactions.'
              }
            >
              <View style={styles.lines}>
                <Text variant="bodyStrong" testID="recap-headline">
                  {r.headline}
                </Text>
                {r.highlights.map((h) => (
                  <View key={h} style={styles.line}>
                    <View style={styles.bullet}>
                      <Dot color={theme.colors.accent} />
                    </View>
                    <Text variant="body" style={styles.lineText}>
                      {h}
                    </Text>
                  </View>
                ))}
              </View>
            </Section>
            <Section title="Top categories">
              {r.topCategories.length === 0 ? (
                <Text variant="body" tone="muted" style={styles.empty} testID="recap-no-categories">
                  {weekly ? 'No spending this week.' : 'No spending this month.'}
                </Text>
              ) : (
                r.topCategories.map((c) => {
                  const cat = lookups.categoriesById.get(c.categoryId);
                  return (
                    <ShareRow
                      key={c.categoryId}
                      icon={cat?.icon ?? 'circle'}
                      color={cat?.color ?? 'c1'}
                      name={cat?.name ?? 'Uncategorized'}
                      amount={
                        <MoneyText
                          amount={c.amount}
                          currency={currency}
                          format={{ cents: 'never' }}
                        />
                      }
                      share={c.amount / biggest}
                      note={categoryNote(c.amount, c.previous)}
                      onPress={() =>
                        goTo(
                          categoryPath(c.categoryId, {
                            side: 'spending',
                            month: period.end.slice(0, 7),
                          }),
                        )
                      }
                      accessibilityLabel={`${cat?.name ?? 'Uncategorized'}, open`}
                      testID={`recap-cat-${c.categoryId}`}
                    />
                  );
                })
              )}
            </Section>
          </>
        }
        side={
          <>
            <Section title="Income and net worth">
              <ListRow
                title="Income"
                leading={<IconBadge icon="banknote" color="c4" />}
                trailing={
                  <DualAmount
                    {...pickDual(display, recap, (x) => x.income)}
                    colorize="flow"
                    format={{ cents: 'never' }}
                  />
                }
              />
              <ListRow
                title="Net worth"
                subtitle={r.netWorthChange === null ? 'Not enough history yet' : undefined}
                leading={<IconBadge icon="chart-line" color="c1" />}
                trailing={
                  r.netWorthChange === null ? undefined : (
                    <DualAmount
                      {...pickDual(display, recap, (x) => x.netWorthChange ?? 0)}
                      colorize="signed"
                      format={{ cents: 'never', sign: 'always' }}
                    />
                  )
                }
              />
            </Section>
            {r.biggestTransactions.length > 0 ? (
              <Section title="Biggest purchases">
                {r.biggestTransactions.map((b) => {
                  const t = lookups.transactionsById.get(b.transactionId);
                  const cat = t?.categoryId ? lookups.categoriesById.get(t.categoryId) : undefined;
                  return (
                    <ListRow
                      key={b.transactionId}
                      title={t?.name ?? 'Purchase'}
                      subtitle={t ? formatShortDate(t.date, today) : undefined}
                      leading={
                        <IconBadge icon={cat?.icon ?? 'circle'} color={cat?.color ?? 'c1'} />
                      }
                      trailing={<MoneyText amount={b.amount} currency={currency} />}
                      onPress={t && (() => setOpen(t))}
                      testID={`recap-txn-${b.transactionId}`}
                    />
                  );
                })}
              </Section>
            ) : null}
          </>
        }
      />
      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  lines: { gap: theme.space.sm },
  line: { flexDirection: 'row', gap: theme.space.sm },
  // As tall as a line of text, so the dot sits in its middle.
  bullet: { height: theme.type.body.lineHeight, justifyContent: 'center' },
  lineText: { flex: 1 },
  empty: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
}));
