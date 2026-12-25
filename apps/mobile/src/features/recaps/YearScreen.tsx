import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  formatMoney,
  formatMonthShort,
  formatShortDate,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { BarChart } from '../../design/components/charts/Charts';
import { Columns } from '../../design/components/Columns';
import { Dot } from '../../design/components/Controls';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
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
import { goTo } from '../../navigation/navigate';
import { DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { skippedTransactionsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { useWorth } from '../passes/worth';
import { categoryPath } from '../reports/category';
import { changeText, formatShare } from '../reports/format';
import { filterPath } from '../transactions/filters';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { RecapSwitch } from './RecapSwitch';
import { reviewYears, yearLines, yearReview } from './year';

const TOP = 6;

/**
 * Year in review: what a year cost, month by month, and what it went on. The
 * year still running is compared with the same days of the one before.
 */
export function YearScreen() {
  const data = useFinance();
  const worth = useWorth();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const { theme } = useUnistyles();
  const years = useMemo(() => reviewYears(data, today), [data, today]);
  const [back, setBack] = useState(0);
  const year = years[Math.min(back, years.length - 1)]!;
  const [open, setOpen] = useState<Transaction | null>(null);

  const reviews = useMemo(
    () => display.dual((cur) => yearReview(worth, lookups, { year, currency: cur, today })),
    [display, worth, lookups, year, today],
  );
  const r = reviews.main;
  const lines = useMemo(() => yearLines(r, today), [r, today]);
  const noRate = useMemo(
    () =>
      skippedTransactionsText(
        transactionsWithoutRate(data, lookups.treatment, r.from, r.to, currency),
        currency,
      ),
    [data, lookups, r.from, r.to, currency],
  );

  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });
  const lastYear = String(Number(year) - 1);
  const against = r.running ? `the same days of ${lastYear}` : lastYear;
  const diff = r.previousSpending === null ? null : r.spending - r.previousSpending;
  const kept = r.income - r.spending;
  const empty = r.purchases === 0 && r.income === 0;
  const dates = { from: r.from, to: r.to };

  return (
    <Screen
      title="Year in review"
      back="/budgets"
      actions={<CurrencyChip />}
      testID="screen-recap-year"
    >
      <RecapSwitch value="year" />

      <Hero
        label={r.running ? `Spent so far in ${year}` : `Spent in ${year}`}
        trailing={
          <PeriodSwitcher
            label={year}
            unit="year"
            canGoBack={back < years.length - 1}
            canGoForward={back > 0}
            onStep={(by) => setBack((b) => b - by)}
            testID="year-period"
          />
        }
        caption={
          <>
            {diff === null || r.previousSpending === 0 ? null : (
              <Text variant="label" tone="muted" numeric testID="year-diff">
                {diff === 0
                  ? `The same as ${against}`
                  : `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${against}`}
              </Text>
            )}
            {noRate ? (
              <Text variant="caption" tone="muted" testID="year-no-rate">
                {noRate}
              </Text>
            ) : null}
          </>
        }
        footer={
          empty ? undefined : (
            <BarChart
              data={r.months.map((m) => ({
                label: formatMonthShort(m.month),
                value: Math.max(0, m.spending),
              }))}
              role="accent"
              onSelect={(i) => {
                const { month } = r.months[i]!;
                if (month <= today.slice(0, 7)) goTo(`/recaps/month?month=${month}`);
              }}
              accessibilityLabel={`Spending per month in ${year}`}
              testID="year-bars"
            />
          )
        }
      >
        <DualAmount
          {...pickDual(display, reviews, (x) => x.spending)}
          size="hero"
          align="left"
          format={{ cents: 'never' }}
          testID="year-spending"
        />
      </Hero>

      {empty ? (
        <EmptyState
          icon="calendar"
          title={`Nothing in ${year} yet`}
          message="Add transactions with a sync, an import or a cash entry."
          testID="year-empty"
        />
      ) : (
        <Columns
          main={
            <>
              {lines.length > 0 ? (
                <Section title="In short" padded testID="year-lines">
                  <View style={styles.lines}>
                    {lines.map((l) => (
                      <View key={l} style={styles.line}>
                        <View style={styles.bullet}>
                          <Dot color={theme.colors.accent} />
                        </View>
                        <Text variant="body" style={styles.lineText}>
                          {l}
                        </Text>
                      </View>
                    ))}
                  </View>
                </Section>
              ) : null}
              <Section
                title="What it went on"
                action="Cash flow"
                onAction={() => goTo('/reports')}
                testID="year-categories"
              >
                {r.categories.slice(0, TOP).map((c) => {
                  const cat = lookups.categoriesById.get(c.categoryId);
                  const share = r.spending > 0 ? c.amount / r.spending : null;
                  return (
                    <ShareRow
                      key={c.categoryId}
                      icon={cat?.icon ?? 'circle'}
                      color={cat?.color ?? 'c12'}
                      name={cat?.name ?? 'Uncategorized'}
                      amount={
                        <MoneyText
                          amount={c.amount}
                          currency={currency}
                          format={{ cents: 'never' }}
                        />
                      }
                      share={c.amount / Math.max(1, r.categories[0]!.amount)}
                      note={[
                        share === null ? undefined : `${formatShare(share)} of spending`,
                        c.previous === null
                          ? undefined
                          : changeText(c.amount, c.previous, currency),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      onPress={() =>
                        goTo(categoryPath(c.categoryId, { side: 'spending', ...dates }))
                      }
                      accessibilityLabel={`${cat?.name ?? 'Uncategorized'}, open`}
                      testID={`year-category-${c.categoryId}`}
                    />
                  );
                })}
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
                      {...pickDual(display, reviews, (x) => x.income)}
                      colorize="flow"
                      format={{ cents: 'never' }}
                    />
                  }
                />
                <ListRow
                  title={kept >= 0 ? 'Kept' : 'Spent past your income'}
                  subtitle={
                    r.income > 0 && kept >= 0
                      ? `${formatShare(kept / r.income)} of your income`
                      : undefined
                  }
                  leading={<IconBadge icon="piggy-bank" color="c5" />}
                  trailing={
                    <DualAmount
                      {...pickDual(display, reviews, (x) => Math.abs(x.income - x.spending))}
                      tone={kept >= 0 ? 'default' : 'danger'}
                      format={{ cents: 'never' }}
                    />
                  }
                  testID="year-kept"
                />
                <ListRow
                  title="Net worth"
                  subtitle={r.netWorthChange === null ? 'Not enough history yet' : undefined}
                  leading={<IconBadge icon="chart-line" color="c1" />}
                  trailing={
                    r.netWorthChange === null ? undefined : (
                      <DualAmount
                        {...pickDual(display, reviews, (x) => x.netWorthChange ?? 0)}
                        colorize="signed"
                        format={{ cents: 'never', sign: 'always' }}
                      />
                    )
                  }
                />
              </Section>
              {r.shops.length > 0 ? (
                <Section title="Paid the most" testID="year-shops">
                  {r.shops.slice(0, TOP).map((p) => (
                    <ListRow
                      key={p.key}
                      title={p.name}
                      subtitle={`${p.count} time${p.count === 1 ? '' : 's'}`}
                      leading={<IconBadge icon={p.icon} color={p.color} />}
                      trailing={
                        <MoneyText
                          amount={p.amount}
                          currency={currency}
                          format={{ cents: 'never' }}
                        />
                      }
                      onPress={() =>
                        goTo(filterPath({ ...p.filter, flags: ['spending'], ...dates }, p.name))
                      }
                      testID={`year-shop-${p.key}`}
                    />
                  ))}
                </Section>
              ) : null}
              {r.biggest.length > 0 ? (
                <Section title="Biggest purchases" testID="year-biggest">
                  {r.biggest.map(({ txn, amount }) => {
                    const cat = txn.categoryId
                      ? lookups.categoriesById.get(txn.categoryId)
                      : undefined;
                    return (
                      <ListRow
                        key={txn.id}
                        title={txn.name}
                        subtitle={formatShortDate(txn.date, today)}
                        leading={
                          <IconBadge icon={cat?.icon ?? 'circle'} color={cat?.color ?? 'c12'} />
                        }
                        trailing={<MoneyText amount={amount} currency={currency} />}
                        onPress={() => setOpen(txn)}
                        testID={`year-purchase-${txn.id}`}
                      />
                    );
                  })}
                </Section>
              ) : null}
            </>
          }
        />
      )}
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
}));
