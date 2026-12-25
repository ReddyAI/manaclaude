import { useMemo, useState } from 'react';
import {
  addMonthsToMonth,
  convertAmount,
  daysInMonth,
  firstDayOfMonth,
  formatMoney,
  formatMonth,
  lastDayOfMonth,
  monthOf,
  type BudgetFlexType,
  type BudgetLine,
  type Category,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Columns, splitEvenly, useWide } from '../../design/components/Columns';
import { ProgressBar, SegmentedControl } from '../../design/components/Controls';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { PeriodSwitcher } from '../../design/components/PeriodSwitcher';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { monthSpending, transactionsWithoutRate } from '../../data/metrics';
import { useLookups, useToday } from '../../data/selectors';
import { updateSettings, useSettings } from '../../data/settingsStore';
import { haptic } from '../../design/haptics';
import { useFinance } from '../../data/store';
import { Amount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { budgetsNoRateText, skippedTransactionsText } from '../currency/missingRates';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { goTo } from '../../navigation/navigate';
import { categoryPath } from '../reports/category';
import { copyBudgetsFromPreviousMonth } from './actions';
import { BudgetEditSheet } from './BudgetEditSheet';
import { BudgetLineRow, isOver } from './BudgetLineRow';
import { allCollapsed, budgetGroupKey, setAllCollapsed, toggleCollapsed } from './collapse';
import { headline } from './headline';
import { flexPace, spendingPace } from './pace';
import { SpendingPlanView } from './SpendingPlanView';
import { useBudgetData } from './useBudgetData';

const FLEX_GROUPS: { type: BudgetFlexType; title: string; hint: string }[] = [
  { type: 'flexible', title: 'Flexible', hint: 'Everyday spending you can adjust' },
  { type: 'fixed', title: 'Fixed', hint: 'Bills that are the same every month' },
  { type: 'non_monthly', title: 'Non-monthly', hint: 'Costs that come a few times a year' },
];

type View_ = 'budget' | 'plan';

/**
 * Budgets for a month: what is left at the top, then every category by group
 * with a bar coloured by pace. In Flex mode the number is what is left of the
 * flexible money, with fixed and non-monthly costs apart. The second view is
 * the spending plan: income less bills, savings and planned costs.
 */
export function BudgetsScreen() {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const settings = useSettings();
  const wide = useWide();
  const flexMode = settings.flexBudgeting ?? false;
  const thisMonth = monthOf(today);
  const [month, setMonth] = useState(thisMonth);
  const [view, setView] = useState<View_>('budget');
  const [editing, setEditing] = useState<{ categoryId: string | null } | null>(null);
  const currency = display.reportCurrency;

  const months = useMemo(
    () => [...new Set(data.budgets.map((b) => b.month))].sort(),
    [data.budgets],
  );
  const first = months[0] ?? thisMonth;
  const last = months[months.length - 1] ?? thisMonth;
  const lastAllowed = addMonthsToMonth(thisMonth > last ? thisMonth : last, 1);

  const { budget, flex } = useBudgetData(month, flexMode);
  const noRate = useMemo(() => {
    const cur = display.reportCurrency;
    const end = lastDayOfMonth(month) < today ? lastDayOfMonth(month) : today;
    const txns = transactionsWithoutRate(data, lookups.treatment, firstDayOfMonth(month), end, cur);
    const budgets = data.budgets
      .filter(
        (b) => b.month === month && convertAmount(b.amount, b.currency, cur, data.fxRates) === null,
      )
      .map((b) => ({
        name: lookups.categoriesById.get(b.categoryId)?.name ?? b.categoryId,
        currency: b.currency,
      }));
    return {
      spending: skippedTransactionsText(txns, cur),
      budgets: budgetsNoRateText(budgets, cur),
    };
  }, [data, lookups, month, today, display.reportCurrency]);
  const progressThroughMonth =
    month < thisMonth ? 1 : month > thisMonth ? 0 : Number(today.slice(8, 10)) / daysInMonth(month);
  const daysLeft = month === thisMonth ? daysInMonth(month) - Number(today.slice(8, 10)) + 1 : 0;
  const head = headline(budget, flex, month, daysLeft, currency);
  const over = head.left < 0;
  const used = flex
    ? flex.spent / Math.max(1, flex.budgeted)
    : budget.totalSpent / Math.max(1, budget.totalBudgeted);
  const pace = flex
    ? flexPace(flex, progressThroughMonth)
    : month === thisMonth
      ? spendingPace(monthSpending(data, lookups.treatment, currency, today), budget)
      : over
        ? 'over'
        : 'under';

  const groups = useMemo(() => {
    const sortLines = (lines: BudgetLine[]) => [...lines].sort((a, b) => b.spent - a.spent);
    if (flexMode) {
      return FLEX_GROUPS.map((g) => ({
        id: g.type,
        key: budgetGroupKey(g.type, true),
        title: g.title,
        hint: g.hint,
        lines: sortLines(budget.lines.filter((l) => (l.flexType ?? 'flexible') === g.type)),
      })).filter((g) => g.lines.length > 0);
    }
    return data.categoryGroups
      .map((g) => ({
        id: g.id,
        key: budgetGroupKey(g.id, false),
        title: g.name,
        hint: '',
        lines: sortLines(
          budget.lines.filter((l) => lookups.categoriesById.get(l.categoryId)?.groupId === g.id),
        ),
      }))
      .filter((g) => g.lines.length > 0);
  }, [budget.lines, data.categoryGroups, lookups, flexMode]);

  const collapsed = settings.collapsedBudgetGroups;
  const groupKeys = groups.map((g) => g.key);
  const everyFolded = allCollapsed(collapsed, groupKeys);
  const toggleGroup = (key: string) => {
    updateSettings({ collapsedBudgetGroups: toggleCollapsed(collapsed, key) });
  };

  const choices: Category[] = useMemo(() => {
    const have = new Set(budget.lines.map((l) => l.categoryId));
    return data.categories.filter((c) => c.kind === 'expense' && !have.has(c.id));
  }, [data.categories, budget.lines]);

  const editLine = editing?.categoryId
    ? (data.budgets.find((b) => b.month === month && b.categoryId === editing.categoryId) ?? null)
    : null;
  /** A month still to come has nothing to read, so its row goes straight to the amount. */
  const openLine = (categoryId: string) => {
    if (month > thisMonth) setEditing({ categoryId });
    else goTo(categoryPath(categoryId, { side: 'spending', month }));
  };
  const categoryName = (id: string) => lookups.categoriesById.get(id)?.name ?? id;
  const hasLater = months.some((m) => m > month);

  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });
  const switcher = (
    <PeriodSwitcher
      label={formatMonth(month)}
      unit="month"
      testID="budget-month"
      canGoBack={month > first}
      canGoForward={month < lastAllowed}
      onStep={(by) => setMonth(addMonthsToMonth(month, by))}
    />
  );

  const sections = groups.map((group) => {
    const groupAvail = group.lines.reduce((s, l) => s + l.available, 0);
    const folded = (collapsed ?? []).includes(group.key);
    const leftText = `${money(Math.abs(groupAvail))} ${isOver(groupAvail) ? 'over' : 'left'}`;
    return {
      id: group.id,
      // Rows plus the title: how tall the group is, to even out two columns.
      weight: folded ? 1 : group.lines.length + 1,
      node: (
        <Section
          key={group.id}
          title={group.title}
          caption={folded ? undefined : group.hint}
          trailing={
            <Text variant="label" tone={groupAvail < 0 ? 'danger' : 'muted'} numeric>
              {leftText}
            </Text>
          }
          expanded={!folded}
          onToggle={() => toggleGroup(group.key)}
          titleLabel={`${group.title}, ${leftText}`}
          titleHint={folded ? 'Shows its budgets' : 'Hides its budgets'}
          titleTestID={`budget-group-header-${group.id}`}
          testID={`budget-group-${group.id}`}
        >
          {group.lines.map((line) => (
            <BudgetLineRow
              key={line.categoryId}
              line={line}
              category={lookups.categoriesById.get(line.categoryId)}
              currency={currency}
              marker={progressThroughMonth}
              onPress={() => openLine(line.categoryId)}
            />
          ))}
        </Section>
      ),
    };
  });
  const [leftColumn, rightColumn] = splitEvenly(sections);

  const noRateNotes = (
    <>
      {noRate.spending ? (
        <Text variant="caption" tone="muted" testID="budget-spending-no-rate">
          {noRate.spending}
        </Text>
      ) : null}
      {noRate.budgets ? (
        <Text variant="caption" tone="muted" testID="budget-amount-no-rate">
          {noRate.budgets}
        </Text>
      ) : null}
    </>
  );

  return (
    <Screen
      title="Budgets"
      tab="budgets"
      actions={
        <>
          <CurrencyChip />
          <IconButton
            icon="plus"
            accessibilityLabel="Add a budget"
            onPress={() => setEditing({ categoryId: null })}
            testID="budget-add"
          />
        </>
      }
      testID="screen-budgets"
    >
      <SegmentedControl
        accessibilityLabel="Budgets view"
        value={view}
        onChange={setView}
        options={[
          { value: 'budget', label: 'Budget' },
          { value: 'plan', label: 'Spending plan' },
        ]}
      />

      {view === 'plan' ? (
        <>
          {noRateNotes}
          <SpendingPlanView month={month} trailing={switcher} />
        </>
      ) : budget.lines.length === 0 ? (
        <>
          <HStack justify="flex-end">{switcher}</HStack>
          {noRateNotes}
          <EmptyState
            icon="chart-pie"
            title={`No budgets for ${formatMonth(month)}`}
            message="Start from last month and adjust what you need."
            actionLabel="Copy last month's budgets"
            onAction={() => copyBudgetsFromPreviousMonth(month)}
          />
        </>
      ) : (
        <>
          <Hero
            label={head.label}
            trailing={switcher}
            caption={head.caption}
            footer={
              <>
                <ProgressBar
                  value={used}
                  marker={progressThroughMonth}
                  pace={pace}
                  accessibilityLabel={flex ? 'Flexible money used' : 'Total budget used'}
                />
                {flex && flex.unbudgeted !== 0 ? (
                  <Text variant="caption" tone="muted" testID="flex-unbudgeted">
                    {`${money(flex.unbudgeted)} of it was spent in categories without a budget.`}
                  </Text>
                ) : null}
                {noRateNotes}
              </>
            }
          >
            <Amount
              amount={Math.abs(head.left)}
              currency={currency}
              size="hero"
              align="left"
              tone={over ? 'danger' : 'default'}
              format={{ cents: 'never' }}
              testID="budget-left"
            />
          </Hero>

          {wide ? (
            <Columns even main={leftColumn} side={rightColumn} />
          ) : (
            sections.map((s) => s.node)
          )}

          <HStack justify="space-between" gap="md">
            <Text variant="caption" tone="muted" style={styles.shrink}>
              {!flex && budget.unbudgetedSpent !== 0
                ? `${money(budget.unbudgetedSpent)} spent in categories without a budget`
                : ''}
            </Text>
            {groups.length > 2 ? (
              <Button
                label={everyFolded ? 'Expand all' : 'Collapse all'}
                size="sm"
                variant="ghost"
                onPress={() => {
                  haptic('selection');
                  updateSettings({
                    collapsedBudgetGroups: setAllCollapsed(collapsed, groupKeys, !everyFolded),
                  });
                }}
                testID="budget-groups-toggle-all"
              />
            ) : null}
          </HStack>
        </>
      )}

      <Section title="How it went">
        <ListRow
          title="Month in review"
          subtitle="Where the money went, and what changed"
          leading={<IconBadge icon="calendar" color="c4" />}
          onPress={() => goTo('/recaps/month')}
          showChevron
        />
        <ListRow
          title="Weekly recap"
          subtitle="The last seven days against the week before"
          leading={<IconBadge icon="clock" color="c1" />}
          onPress={() => goTo('/recaps/weekly')}
          showChevron
        />
        <ListRow
          title="Year in review"
          subtitle="What a year cost, and what it went on"
          leading={<IconBadge icon="chart-column" color="c10" />}
          onPress={() => goTo('/recaps/year')}
          showChevron
        />
        <ListRow
          title="Cash flow"
          subtitle="By category, shop, account or tag, for any months"
          leading={<IconBadge icon="arrow-left-right" color="c5" />}
          onPress={() => goTo('/reports')}
          showChevron
        />
      </Section>

      {editing ? (
        <BudgetEditSheet
          key={`${month}-${editing.categoryId ?? 'new'}`}
          visible
          onClose={() => setEditing(null)}
          month={month}
          existing={editLine}
          choices={choices}
          currency={settings.primaryCurrency}
          flexMode={flexMode}
          likelyType={budget.lines.find((l) => l.categoryId === editing.categoryId)?.flexType}
          defaultRollover={settings.defaultRollover ?? false}
          hasLaterMonths={hasLater}
          categoryName={categoryName}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create(() => ({
  shrink: { flexShrink: 1 },
}));
