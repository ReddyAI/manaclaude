import { useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import {
  asMine,
  convertAmount,
  monthlyEquivalent,
  parseMoneyInput,
  spendingPlan,
  toMajor,
  type RecurringItem,
  type YearMonth,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Card } from '../../design/components/Card';
import { ProgressBar, TextField } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useBills } from '../../data/bills';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { DualAmount } from '../currency/Amount';
import { billNoRateText, savingsNoRateText, skippedItemsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { updatePlanning, usePlanning } from '../planning/usePlanning';
import { useBillParts } from '../sharing/useBillParts';
import { spentByCategory } from './useBudgetData';

/**
 * Spending Plan: expected income minus bills and savings leaves what you can
 * spend. Bills and income come from the recurring list (per-month equivalent);
 * savings is the monthly contribution from the Planning screen.
 */
export function SpendingPlanView({
  month,
  trailing,
}: {
  month: YearMonth;
  /** The month switcher, beside the number's label. */
  trailing?: ReactNode;
}) {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const planning = usePlanning();
  const parts = useBillParts();
  // A shared bill costs you your part.
  const { items: billed } = useBills();
  const recurring = useMemo(() => asMine(billed, parts), [billed, parts]);
  const [savingsText, setSavingsText] = useState(
    String(toMajor(planning.monthlyContribution, planning.currency)),
  );

  const plan = useMemo(
    () =>
      display.dual((cur) =>
        spendingPlan({
          recurring,
          savings:
            convertAmount(planning.monthlyContribution, planning.currency, cur, data.fxRates) ?? 0,
          spentByCategory: spentByCategory(data, lookups.treatment, month, cur, today),
          convert: (amount, from) => convertAmount(amount, from, cur, data.fxRates) ?? 0,
        }),
      ),
    [
      data,
      recurring,
      lookups,
      month,
      today,
      display,
      planning.monthlyContribution,
      planning.currency,
    ],
  );
  const p = plan.main;
  const used = p.leftToSpend > 0 ? p.flexibleSpent / p.leftToSpend : p.flexibleSpent > 0 ? 2 : 0;

  const bills = useMemo(
    () =>
      recurring
        .filter((r) => r.status === 'active' && (r.kind === 'bill' || r.kind === 'subscription'))
        .sort((a, b) => Math.abs(monthlyEquivalent(b)) - Math.abs(monthlyEquivalent(a))),
    [recurring],
  );

  // What the plan's totals leave out for want of an exchange rate (they add 0).
  const noRate = useMemo(() => {
    const cur = display.reportCurrency;
    const counted = (r: RecurringItem) =>
      r.status === 'active' &&
      (r.kind === 'income' || r.kind === 'bill' || r.kind === 'subscription');
    const items = billed.filter(
      (r) =>
        counted(r) && convertAmount(monthlyEquivalent(r), r.currency, cur, data.fxRates) === null,
    );
    const savings =
      planning.monthlyContribution !== 0 &&
      convertAmount(planning.monthlyContribution, planning.currency, cur, data.fxRates) === null;
    return {
      currency: cur,
      ids: new Set(items.map((r) => r.id)),
      items: skippedItemsText(items, cur),
      savings: savings ? savingsNoRateText(planning.currency, cur) : null,
    };
  }, [
    billed,
    data.fxRates,
    display.reportCurrency,
    planning.monthlyContribution,
    planning.currency,
  ]);

  const commitSavings = () => {
    const parsed = parseMoneyInput(savingsText, planning.currency);
    if (parsed !== null && parsed >= 0) updatePlanning(planning, { monthlyContribution: parsed });
    else setSavingsText(String(toMajor(planning.monthlyContribution, planning.currency)));
  };

  const row = (label: string, sign: '+' | '−' | '=', pick: (v: typeof p) => number, id: string) => (
    <View key={id} style={styles.row(sign === '=')} testID={`plan-${id}`}>
      <HStack gap="md">
        <Text variant="title" tone="muted" style={styles.sign}>
          {sign}
        </Text>
        <VStack flex={1}>
          <Text variant={sign === '=' ? 'bodyStrong' : 'body'}>{label}</Text>
        </VStack>
        <DualAmount {...pickDual(display, plan, pick)} format={{ cents: 'never' }} />
      </HStack>
    </View>
  );

  return (
    <View testID="spending-plan">
      <VStack gap="md">
        <Hero
          label={p.remaining < 0 ? 'Over the plan by' : 'Left to spend this month'}
          trailing={trailing}
          caption="After bills, savings and what you already spent"
          footer={
            <ProgressBar value={used} pace accessibilityLabel="Share of spendable money used" />
          }
        >
          <DualAmount
            {...pickDual(display, plan, (v) => Math.abs(v.remaining))}
            size="hero"
            align="left"
            tone={p.remaining < 0 ? 'danger' : 'default'}
            format={{ cents: 'never' }}
            testID="plan-remaining"
          />
        </Hero>

        <Section title="The plan">
          {row('Expected income', '+', (v) => v.income, 'income')}
          {row('Bills and subscriptions', '−', (v) => v.bills, 'bills')}
          {row('Savings', '−', (v) => v.savings, 'savings')}
          {row('You can spend', '=', (v) => v.leftToSpend, 'left')}
        </Section>
        {noRate.items ? (
          <Text variant="caption" tone="muted" testID="plan-items-no-rate">
            {noRate.items}
          </Text>
        ) : null}
        {noRate.savings ? (
          <Text variant="caption" tone="muted" testID="plan-savings-no-rate">
            {noRate.savings}
          </Text>
        ) : null}

        <Card>
          <VStack gap="sm">
            <TextField
              label={`Savings per month (${planning.currency})`}
              value={savingsText}
              onChangeText={setSavingsText}
              onEndEditing={commitSavings}
              onBlur={commitSavings}
              keyboardType="decimal-pad"
              testID="plan-savings-input"
            />
            <Text variant="caption" tone="muted">
              Also the monthly contribution in your retirement plan.
            </Text>
          </VStack>
        </Card>

        <Section title="Bills in this plan" caption="What each one costs per month">
          {bills.map((r) => {
            const cat = r.categoryId ? lookups.categoriesById.get(r.categoryId) : undefined;
            const perMonth = monthlyEquivalent(r);
            return (
              <ListRow
                key={r.id}
                title={r.name}
                subtitle={[
                  r.frequency === 'monthly' ? 'Monthly' : `${r.frequency}, per month shown`,
                  parts.has(r.id) ? 'your part' : null,
                  noRate.ids.has(r.id) ? billNoRateText(r.currency, noRate.currency) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                leading={<IconBadge icon={cat?.icon ?? 'repeat'} color={cat?.color ?? 'c1'} />}
                trailing={
                  <DualAmount
                    {...pickDual(
                      display,
                      display.dual(
                        (cur) => convertAmount(perMonth, r.currency, cur, data.fxRates) ?? 0,
                      ),
                      (v) => v,
                    )}
                    size="small"
                    format={{ cents: 'never' }}
                  />
                }
                testID={`plan-bill-${r.id}`}
              />
            );
          })}
        </Section>
      </VStack>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  // The result sits under a line, like the end of a sum.
  row: (total: boolean) => ({
    marginHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
    borderTopWidth: total ? theme.size.hairline : 0,
    borderColor: theme.colors.borderStrong,
  }),
  sign: { width: theme.size.iconMd, textAlign: 'center' },
}));
