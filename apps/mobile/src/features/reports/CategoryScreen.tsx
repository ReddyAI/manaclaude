import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  addMonthsToMonth,
  daysInMonth,
  firstDayOfMonth,
  formatMoney,
  formatMonth,
  formatMonthShort,
  formatShortDate,
  lastDayOfMonth,
  monthOf,
  UNCATEGORIZED,
  type LocalDate,
  type Transaction,
  type YearMonth,
} from '@manaclaude/shared';
import { BarChart } from '../../design/components/charts/Charts';
import { Columns } from '../../design/components/Columns';
import { ProgressBar } from '../../design/components/Controls';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { PeriodSwitcher } from '../../design/components/PeriodSwitcher';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { ShareRow } from '../../design/components/ShareRow';
import { Text } from '../../design/components/Text';
import { transactionsWithoutRate } from '../../data/metrics';
import { useLookups, useToday, type Lookups } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { goTo } from '../../navigation/navigate';
import { BudgetEditSheet } from '../budgets/BudgetEditSheet';
import { isOver, spentOfText, usedShare } from '../budgets/BudgetLineRow';
import { budgetForMonth } from '../budgets/useBudgetData';
import { CurrencyChip } from '../currency/CurrencyChip';
import { skippedTransactionsText } from '../currency/missingRates';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { DetailRow } from '../transactions/DetailRow';
import { describeTransaction, type TransactionListRow } from '../transactions/display';
import { filterPath } from '../transactions/filters';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import { TransactionRow } from '../transactions/TransactionRow';
import { partsBy } from './breakdown';
import { transactionsForCategory } from './cashFlow';
import { categoryByMonth, monthsAround, usualMonth, yearSoFar, type Side } from './category';
import { countedTransactions, firstMonth } from './counted';
import { formatShare } from './format';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Rows shown before "See all". */
const ROWS = 8;
const SHOPS = 5;

/**
 * One category on its own: what a month came to against its usual, the twelve
 * months around it (tap one to read it), its budget, its transactions and the
 * shops the money went to. Opened from a budget, a report and a recap.
 */
export function CategoryScreen() {
  const params = useLocalSearchParams<{
    id?: string;
    side?: string;
    month?: string;
    from?: string;
    to?: string;
  }>();
  const data = useFinance();
  const lookups = useLookups();
  const settings = useSettings();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const thisMonth = monthOf(today);
  const [open, setOpen] = useState<Transaction | null>(null);
  const [editing, setEditing] = useState(false);

  const categoryId = params.id || UNCATEGORIZED;
  const category = lookups.categoriesById.get(categoryId);
  const side: Side =
    params.side === 'income' || params.side === 'spending'
      ? params.side
      : category?.kind === 'income'
        ? 'income'
        : 'spending';
  /** The dates of the report this was opened from. */
  const reportFrom = params.from && DATE.test(params.from) ? params.from : null;
  const reportTo = params.to && DATE.test(params.to) ? params.to : null;
  const asked = params.month && MONTH.test(params.month) ? params.month : undefined;
  const start = asked ?? (reportTo ? monthOf(reportTo) : thisMonth);
  const [month, setMonth] = useState<YearMonth>(start > thisMonth ? thisMonth : start);

  const byMonth = useMemo(
    () => categoryByMonth(data, lookups.treatment, { categoryId, side, currency }),
    [data, lookups, categoryId, side, currency],
  );
  const oldest = useMemo(() => firstMonth(data.transactions), [data.transactions]);
  const bars = useMemo(() => monthsAround(month, thisMonth), [month, thisMonth]);
  /** The dates of the twelve bars. */
  const around = useMemo(
    () => ({ from: firstDayOfMonth(bars[0]!), to: lastDayOfMonth(bars[bars.length - 1]!) }),
    [bars],
  );
  const amount = byMonth.get(month) ?? 0;
  const usual = usualMonth(byMonth, month, oldest);
  const from = firstDayOfMonth(month);
  const to = lastDayOfMonth(month) < today ? lastDayOfMonth(month) : today;

  const txns = useMemo(
    () =>
      transactionsForCategory(data, lookups.treatment, { from, to, categoryId, side, currency }),
    [data, lookups, from, to, categoryId, side, currency],
  );
  const report = useMemo(() => {
    // One month is what the page shows already.
    if (!reportFrom || !reportTo || monthOf(reportFrom) === monthOf(reportTo)) return null;
    const dates = { from: reportFrom, to: reportTo };
    const list = transactionsForCategory(data, lookups.treatment, {
      ...dates,
      categoryId,
      side,
      currency,
    });
    // What the report counted, so a purchase that money came back for is here at what it cost.
    const total = countedTransactions(data, lookups.treatment, { ...dates, currency })
      .filter((c) => c.side === side && (c.txn.categoryId ?? UNCATEGORIZED) === categoryId)
      .reduce((s, c) => s + c.amount, 0);
    return list.length > 0 ? { ...dates, list, total } : null;
  }, [data, lookups, reportFrom, reportTo, categoryId, side, currency]);

  const shops = useMemo(() => {
    const counted = countedTransactions(data, lookups.treatment, { ...around, currency }).filter(
      (c) => (c.txn.categoryId ?? UNCATEGORIZED) === categoryId,
    );
    return partsBy('shop', side, counted, null, lookups, data.tags).filter((p) => p.amount > 0);
  }, [data, lookups, around, currency, categoryId, side]);

  const budget = useMemo(
    () => budgetForMonth(data, lookups.treatment, month, currency, today),
    [data, lookups, month, currency, today],
  );
  const line = budget.lines.find((l) => l.categoryId === categoryId);
  const canBudget =
    side === 'spending' && category?.kind === 'expense' && !category.excludeFromBudget;
  const existing =
    data.budgets.find((b) => b.month === month && b.categoryId === categoryId) ?? null;

  const noRate = useMemo(
    () =>
      skippedTransactionsText(
        transactionsWithoutRate(data, lookups.treatment, from, to, currency).filter(
          (t) => (t.categoryId ?? UNCATEGORIZED) === categoryId,
        ),
        currency,
      ),
    [data, lookups, from, to, currency, categoryId],
  );

  const name = category?.name ?? 'Uncategorized';
  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });
  const monthName = formatMonth(month).split(' ')[0];
  const running = month === thisMonth;
  const verb = side === 'income' ? 'Came in' : 'Spent';
  const usualText = (() => {
    if (!usual) return undefined;
    if (running) return `${money(usual.amount)} in a usual month`;
    const diff = amount - usual.amount;
    if (Math.abs(diff) < Math.max(100, Math.abs(usual.amount) * 0.01)) return 'A usual month';
    return `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than usual`;
  })();
  const listPath = (dates: { from: LocalDate; to: LocalDate }) =>
    filterPath({ categoryIds: [categoryId], flags: [side], ...dates }, name);

  const year = month.slice(0, 4);
  const lastYear = String(Number(year) - 1);
  const sameMonthLastYear = `${lastYear}${month.slice(4)}`;
  const highest = [...byMonth.entries()].reduce<[YearMonth, number] | null>(
    (top, m) => (top === null || m[1] > top[1] ? [m[0], m[1]] : top),
    null,
  );
  const progress = running ? Number(today.slice(8, 10)) / daysInMonth(month) : undefined;
  const mostAtShop = Math.max(1, shops[0]?.amount ?? 0);

  return (
    <Screen title={name} back="/reports" actions={<CurrencyChip />} testID="screen-category">
      <Hero
        label={`${verb} in ${monthName}`}
        trailing={
          <PeriodSwitcher
            label={formatMonth(month)}
            unit="month"
            testID="category-month"
            canGoBack={oldest !== null && month > oldest}
            canGoForward={month < thisMonth}
            onStep={(by) => setMonth(addMonthsToMonth(month, by))}
          />
        }
        caption={
          usualText || noRate ? (
            <>
              {usualText ? (
                <Text variant="label" tone="muted" numeric testID="category-usual">
                  {usualText}
                </Text>
              ) : null}
              {noRate ? (
                <Text variant="caption" tone="muted" testID="category-no-rate">
                  {noRate}
                </Text>
              ) : null}
            </>
          ) : undefined
        }
        footer={
          <BarChart
            data={bars.map((m) => ({
              label: formatMonthShort(m),
              value: Math.max(0, byMonth.get(m) ?? 0),
            }))}
            role={side === 'income' ? 'income' : 'accent'}
            highlightIndex={bars.indexOf(month)}
            level={usual ? Math.max(0, usual.amount) : undefined}
            onSelect={(i) => setMonth(bars[i]!)}
            accessibilityLabel={`${name} per month`}
            testID="category-bars"
          />
        }
      >
        <MoneyText
          amount={amount}
          currency={currency}
          size="hero"
          format={{ cents: 'never' }}
          testID="category-total"
        />
      </Hero>

      {line && canBudget ? (
        <Section
          title="Budget"
          action="Edit"
          onAction={() => setEditing(true)}
          actionTestID="category-budget-edit"
          padded
          testID="category-budget"
        >
          <VStack gap="sm">
            <Text variant="bodyStrong" tone={isOver(line.available) ? 'danger' : 'default'} numeric>
              {`${money(Math.abs(line.available))} ${isOver(line.available) ? 'over' : 'left'}`}
            </Text>
            <ProgressBar
              value={usedShare(line)}
              marker={line.flexType === 'fixed' ? undefined : progress}
              pace
              accessibilityLabel={`${name} budget used`}
            />
            <Text variant="caption" tone="muted" numeric>
              {spentOfText(line, currency)}
            </Text>
          </VStack>
        </Section>
      ) : canBudget && running ? (
        <Section testID="category-budget">
          <ListRow
            title="Set a budget"
            subtitle={usual ? `A usual month is ${money(usual.amount)}` : 'For this month and on'}
            leading={<IconBadge icon="chart-pie" color="c4" />}
            onPress={() => setEditing(true)}
            showChevron
            testID="category-budget-add"
          />
        </Section>
      ) : null}

      <Columns
        main={
          <Section
            title="Transactions"
            note={String(txns.length)}
            action={txns.length > ROWS ? 'See all' : undefined}
            onAction={() => goTo(listPath({ from, to }))}
            actionTestID="category-see-all"
            testID="category-transactions"
          >
            {txns.length === 0 ? (
              <EmptyState
                icon="list"
                title={`Nothing in ${monthName}`}
                message={
                  byMonth.size === 0
                    ? 'No transaction in this category counts in reports yet.'
                    : 'Tap a month in the chart to see what it was made of.'
                }
                testID="category-empty"
              />
            ) : (
              txns
                .slice(0, ROWS)
                .map((t) => (
                  <TransactionRow
                    key={t.id}
                    row={dated(t, lookups, today)}
                    lookups={lookups}
                    onOpen={setOpen}
                  />
                ))
            )}
            {report ? (
              <ListRow
                title={`${formatShortDate(report.from, today)} to ${formatShortDate(report.to, today)}`}
                subtitle={`${report.list.length} transaction${report.list.length === 1 ? '' : 's'}, the dates of the report`}
                leading={<IconBadge icon="calendar" color="c12" />}
                trailing={
                  <MoneyText
                    amount={report.total}
                    currency={currency}
                    format={{ cents: 'never' }}
                  />
                }
                onPress={() => goTo(listPath({ from: report.from, to: report.to }))}
                showChevron
                testID="category-report-dates"
              />
            ) : null}
          </Section>
        }
        side={
          <>
            {shops.length > 0 ? (
              <Section
                title={side === 'income' ? 'Where it came from' : 'Where it went'}
                caption={`${formatMonth(bars[0]!)} to ${formatMonth(bars[bars.length - 1]!)}`}
                testID="category-shops"
              >
                {shops.slice(0, SHOPS).map((p) => (
                  <ShareRow
                    key={p.key}
                    icon={p.icon}
                    color={p.color}
                    name={p.name}
                    amount={
                      <MoneyText
                        amount={p.amount}
                        currency={currency}
                        format={{ cents: 'never' }}
                      />
                    }
                    share={p.amount / mostAtShop}
                    note={`${p.count} time${p.count === 1 ? '' : 's'}${
                      p.share === null ? '' : `, ${formatShare(p.share)}`
                    }`}
                    onPress={() =>
                      goTo(
                        filterPath(
                          { ...p.filter, categoryIds: [categoryId], flags: [side], ...around },
                          p.name,
                        ),
                      )
                    }
                    accessibilityLabel={`${p.name}, see transactions`}
                    testID={`category-shop-${p.key}`}
                  />
                ))}
              </Section>
            ) : null}
            {highest ? (
              <Section title="Over time" testID="category-over-time">
                {usual ? (
                  <DetailRow
                    label="A usual month"
                    value={`${money(usual.amount)}, over ${usual.months} months`}
                  />
                ) : null}
                <DetailRow
                  label={`${year}${month.endsWith('-12') && !running ? '' : ` to ${formatMonthShort(month)}`}`}
                  value={money(yearSoFar(byMonth, month))}
                />
                {oldest !== null && oldest < `${lastYear}-01` ? (
                  <DetailRow
                    label={`${lastYear}${month.endsWith('-12') ? '' : ` to ${formatMonthShort(month)}`}`}
                    value={money(yearSoFar(byMonth, sameMonthLastYear))}
                  />
                ) : null}
                <DetailRow
                  label="Highest month"
                  value={`${money(highest[1])} in ${formatMonth(highest[0])}`}
                  onPress={() => setMonth(highest[0])}
                  action="Open"
                />
              </Section>
            ) : null}
          </>
        }
      />

      <TransactionDetailSheet txn={open} lookups={lookups} onClose={() => setOpen(null)} />
      {editing && category ? (
        <BudgetEditSheet
          key={month}
          visible
          onClose={() => setEditing(false)}
          month={month}
          existing={existing}
          choices={[category]}
          forCategory={categoryId}
          currency={settings.primaryCurrency}
          flexMode={settings.flexBudgeting ?? false}
          likelyType={line?.flexType}
          defaultRollover={settings.defaultRollover ?? false}
          hasLaterMonths={data.budgets.some((b) => b.month > month)}
          categoryName={() => name}
        />
      ) : null}
    </Screen>
  );
}

/** Every row here is in the same category, so the day says more. */
function dated(txn: Transaction, lookups: Lookups, today: LocalDate): TransactionListRow {
  const row = describeTransaction(txn, lookups);
  const parts = [
    txn.pending ? 'Pending' : undefined,
    formatShortDate(txn.date, today),
    row.about,
    lookups.accountsById.get(txn.accountId)?.name,
  ];
  return { ...row, subtitle: parts.filter(Boolean).join(' · ') };
}
