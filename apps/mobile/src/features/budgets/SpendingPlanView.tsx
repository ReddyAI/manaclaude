import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { daysInMonth, formatMoney, monthOf, type YearMonth } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Columns } from '../../design/components/Columns';
import { ProgressBar } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { Icon } from '../../design/components/Icon';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { PressableRow } from '../../design/components/PressableRow';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useOpened } from '../../design/useOpened';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { goTo, goToScreen } from '../../navigation/navigate';
import { DualAmount } from '../currency/Amount';
import { billNoRateText, savingsNoRateText, skippedItemsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { updatePlanning, usePlanning } from '../planning/usePlanning';
import { setPlannedIncome } from './actions';
import { spentText } from './headline';
import { useMonthPlan } from './plan';
import { PlanAmountSheet } from './PlanAmountSheet';
import { PlannedCosts } from './PlannedCosts';
import { billsNote, billWhen, incomeNote, monthName, setAsideNote } from './planText';

/**
 * Spending plan: what comes in this month, less bills, savings and costs you
 * know are coming, is what you can spend. Income and savings change with a
 * tap; bills are the ones on Recurring.
 */
export function SpendingPlanView({
  month,
  trailing,
}: {
  month: YearMonth;
  /** The month switcher, beside the number's label. */
  trailing?: ReactNode;
}) {
  const today = useToday();
  const lookups = useLookups();
  const display = useMoneyDisplay();
  const { planning: saved, plannedIncome, primaryCurrency } = useSettings();
  const planning = usePlanning();
  const plan = useMonthPlan(month);
  const [sheet, setSheet] = useState<'income' | 'savings' | null>(null);
  const incomeOpened = useOpened(sheet === 'income');
  const savingsOpened = useOpened(sheet === 'savings');

  const p = plan.main;
  const { currency } = p;
  const now = monthOf(today);
  const name = monthName(month);
  const money = (v: number) => formatMoney(v, currency, { cents: 'never' });
  const day = Number(today.slice(8, 10));
  const length = daysInMonth(month);
  const daysLeft = month === now ? length - day + 1 : 0;
  const progress = month < now ? 1 : month > now ? 0 : day / length;
  const used = p.leftToSpend > 0 ? p.spent / p.leftToSpend : p.spent > 0 ? 2 : 0;
  // With nothing known to come in, "left" would only be the bills below zero.
  const noIncome = p.income === 0 && month >= now;
  const over = p.remaining < 0;

  const hero = noIncome ? (
    <Hero
      label={month === now ? `Spent in ${name}` : name}
      trailing={trailing}
      caption="Bills are not in this. Say what comes in, and the plan shows what is left to spend."
      footer={
        <Button
          label="Set your income"
          icon="plus"
          variant="secondary"
          onPress={() => setSheet('income')}
          testID="plan-set-income"
        />
      }
    >
      <DualAmount
        {...pickDual(display, plan, (v) => v.spent)}
        size="hero"
        align="left"
        format={{ cents: 'never' }}
        testID="plan-spent"
      />
    </Hero>
  ) : (
    <Hero
      label={
        over
          ? `Over the plan in ${name}`
          : month < now
            ? `Left over in ${name}`
            : `Left to spend in ${name}`
      }
      trailing={trailing}
      caption={spentText(
        { spent: p.spent, of: Math.max(0, p.leftToSpend), left: p.remaining },
        daysLeft,
        currency,
      )}
      footer={
        <ProgressBar
          value={used}
          marker={progress}
          pace
          accessibilityLabel="Share of spendable money used"
        />
      }
    >
      <DualAmount
        {...pickDual(display, plan, (v) => Math.abs(v.remaining))}
        size="hero"
        align="left"
        tone={over ? 'danger' : 'default'}
        format={{ cents: 'never' }}
        testID="plan-remaining"
      />
    </Hero>
  );

  const line = (
    id: string,
    sign: '+' | '−' | '=',
    label: string,
    note: string | null,
    pick: (v: typeof p) => number,
    onPress?: () => void,
  ) => {
    const row = (
      <View style={styles.line(sign === '=')} testID={onPress ? undefined : `plan-${id}`}>
        <Text variant="title" tone="muted" style={styles.sign}>
          {sign}
        </Text>
        <VStack flex={1} gap="xxs">
          <Text variant={sign === '=' ? 'bodyStrong' : 'body'}>{label}</Text>
          {note ? (
            <Text variant="caption" tone="muted">
              {note}
            </Text>
          ) : null}
        </VStack>
        <DualAmount {...pickDual(display, plan, pick)} format={{ cents: 'never' }} />
        <View style={styles.chevron}>
          {onPress ? <Icon name="chevron-right" size="sm" tone="faint" /> : null}
        </View>
      </View>
    );
    return onPress ? (
      <PressableRow
        key={id}
        onPress={onPress}
        pressHaptic="tap"
        accessibilityLabel={[label, money(pick(p)), note].filter(Boolean).join(', ')}
        testID={`plan-${id}`}
      >
        {row}
      </PressableRow>
    ) : (
      <View key={id}>{row}</View>
    );
  };

  const leftOut = skippedItemsText(p.leftOut, currency);
  const savingsLeftOut =
    saved && saved.monthlyContribution > 0 && p.missingRates.includes(saved.currency)
      ? savingsNoRateText(saved.currency, currency)
      : null;

  const setIn = p.incomeSetIn;
  const theBills = (
    <Section
      title={`Bills in ${name}`}
      action="See all"
      onAction={() => goToScreen('/recurring')}
      testID="plan-bill-list"
    >
      {p.billList.length === 0 ? (
        <Text variant="body" tone="muted" style={styles.none}>
          No bills fall in this month.
        </Text>
      ) : (
        p.billList.map((bill) => {
          const { item } = bill;
          const cat = item.categoryId ? lookups.categoriesById.get(item.categoryId) : undefined;
          const noRate = p.missingRates.includes(item.currency);
          return (
            <ListRow
              key={item.id}
              title={item.name}
              subtitle={noRate ? billNoRateText(item.currency, currency) : billWhen(bill, today)}
              leading={<IconBadge icon={cat?.icon ?? 'repeat'} color={cat?.color ?? 'c1'} />}
              trailing={
                <DualAmount
                  {...pickDual(
                    display,
                    plan,
                    (v) => v.billList.find((b) => b.item.id === item.id)?.amount ?? 0,
                  )}
                  size="small"
                  format={{ cents: 'auto' }}
                />
              }
              onPress={() => goTo(`/recurring/${item.id}`)}
              testID={`plan-bill-${item.id}`}
            />
          );
        })
      )}
    </Section>
  );

  return (
    <View style={styles.view} testID="spending-plan">
      {hero}
      <Columns
        main={
          <>
            <Section title="The plan">
              {line(
                'income',
                '+',
                'Income',
                incomeNote(p, now),
                (v) => v.income,
                () => setSheet('income'),
              )}
              {line(
                'bills',
                '−',
                'Bills and subscriptions',
                billsNote(p, now),
                (v) => v.bills,
                () => goToScreen('/recurring'),
              )}
              {p.billList.some((b) => b.rare)
                ? line('set-aside', '−', 'Bigger bills', setAsideNote(p), (v) => v.setAside)
                : null}
              {p.planned > 0
                ? line('planned', '−', 'Planned costs', 'Not paid yet', (v) => v.planned)
                : null}
              {line(
                'savings',
                '−',
                'Savings',
                saved ? 'Every month' : 'Tap to put some away each month',
                (v) => v.savings,
                () => setSheet('savings'),
              )}
              {line('left', '=', 'You can spend', null, (v) => v.leftToSpend)}
            </Section>
            {leftOut ? (
              <Text variant="caption" tone="muted" testID="plan-items-no-rate">
                {leftOut}
              </Text>
            ) : null}
            {savingsLeftOut ? (
              <Text variant="caption" tone="muted" testID="plan-savings-no-rate">
                {savingsLeftOut}
              </Text>
            ) : null}
            <PlannedCosts key={month} month={month} />
          </>
        }
        side={theBills}
      />
      {incomeOpened ? (
        <PlanAmountSheet
          visible={sheet === 'income'}
          onClose={() => setSheet(null)}
          title={`Income in ${name}`}
          note={
            setIn !== null && setIn !== month
              ? `This is the amount you set for ${monthName(setIn)}. Set another one here, and it holds from ${name} on.`
              : p.hasPay
                ? `Without an amount of your own the plan counts what came in, ${money(p.received)}, and the pay still to come, ${money(p.payToCome)}.`
                : `Without an amount the plan counts what came in, ${money(p.received)}. No regular pay is known, so yours holds for later months too, until you change it.`
          }
          label={`What you expect in ${name}`}
          amount={setIn === null ? null : (plannedIncome?.[setIn] ?? null)}
          currency={primaryCurrency}
          onSave={(amount) => setPlannedIncome(month, amount)}
          clear={
            setIn === month
              ? { label: 'Count it', onPress: () => setPlannedIncome(month, null) }
              : undefined
          }
          testID="plan-income-sheet"
        />
      ) : null}
      {savingsOpened ? (
        <PlanAmountSheet
          visible={sheet === 'savings'}
          onClose={() => setSheet(null)}
          title="Savings"
          note="What you put away each month comes off before you spend. Planning uses the same amount for retirement."
          label="Put away each month"
          amount={saved ? { amount: saved.monthlyContribution, currency: saved.currency } : null}
          currency={planning.currency}
          fixedCurrency
          onSave={({ amount }) => updatePlanning(planning, { monthlyContribution: amount })}
          testID="plan-savings-sheet"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  view: { gap: theme.space.md },
  // The result sits under a line, like the end of a sum.
  line: (total: boolean) => ({
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    minHeight: theme.size.touchTarget,
    marginHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
    borderTopWidth: total ? theme.size.hairline : 0,
    borderColor: theme.colors.borderStrong,
  }),
  sign: { width: theme.size.iconMd, textAlign: 'center' },
  // Keeps the amounts in one column, whether or not a line opens something.
  chevron: { width: theme.size.iconSm },
  none: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.lg },
}));
