import { useMemo, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import {
  classifyAccountType,
  convertAmount,
  formatMonthShort,
  monthOf,
  parseMoneyInput,
  projectFire,
  toMajor,
  type Goal,
} from '@manaclaude/shared';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { LineChart } from '../../design/components/charts/Charts';
import { LineKey } from '../../design/components/charts/LineKey';
import { Columns, useWide } from '../../design/components/Columns';
import { ProgressBar, SegmentedControl, TextField } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { PressableRow } from '../../design/components/PressableRow';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useOpened } from '../../design/useOpened';
import { accountsWithoutRate, countsInNetWorth } from '../../data/metrics';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { Amount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { noRateText } from '../networth/leftOut';
import { GoalSheet } from './GoalSheet';
import { goalStatus, leftOutText } from './goalStatus';
import { chanceText, MONTE_CARLO_RUNS, runMonteCarlo } from './monteCarlo';
import { updatePlanning, usePlanning, type Planning } from './usePlanning';

type Field =
  | { key: 'currentAge' | 'retirementAge'; label: string; kind: 'int' }
  | {
      key: 'annualReturn' | 'inflation' | 'withdrawalRate' | 'volatility';
      label: string;
      kind: 'percent';
    }
  | { key: 'monthlyContribution' | 'annualExpenses'; label: string; kind: 'money' };

const FIELDS: Field[] = [
  { key: 'currentAge', label: 'Your age', kind: 'int' },
  { key: 'retirementAge', label: 'Retire at age', kind: 'int' },
  { key: 'annualReturn', label: 'Yearly return (%)', kind: 'percent' },
  { key: 'inflation', label: 'Inflation (%)', kind: 'percent' },
  { key: 'volatility', label: 'Yearly swings (%)', kind: 'percent' },
  { key: 'withdrawalRate', label: 'Withdrawal rate (%)', kind: 'percent' },
  { key: 'monthlyContribution', label: 'Saved each month', kind: 'money' },
  { key: 'annualExpenses', label: 'Yearly spending in retirement', kind: 'money' },
];

/** 0.07 -> "7%", 0.035 -> "3.5%" */
function pctText(v: number): string {
  return `${Math.round(v * 1000) / 10}%`;
}

function show(field: Field, p: Planning): string {
  const v = p[field.key];
  if (field.kind === 'percent') return String(Math.round(v * 10_000) / 100);
  if (field.kind === 'money') return String(toMajor(v, p.currency));
  return String(v);
}

/** One number the user can type. Commits when editing ends; bad input snaps back. */
function AssumptionField({ field, planning }: { field: Field; planning: Planning }) {
  const [text, setText] = useState(show(field, planning));
  const commit = () => {
    const n = Number(text);
    if (field.kind === 'money') {
      const parsed = parseMoneyInput(text, planning.currency);
      if (parsed !== null && parsed >= 0) return updatePlanning(planning, { [field.key]: parsed });
    } else if (Number.isFinite(n) && n >= 0 && text.trim() !== '') {
      if (field.kind === 'percent' && n <= 100)
        return updatePlanning(planning, { [field.key]: n / 100 });
      if (field.kind === 'int' && n <= 110 && Number.isInteger(n))
        return updatePlanning(planning, { [field.key]: n });
    }
    setText(show(field, planning));
  };
  return (
    <View style={styles.field(field.kind === 'money')}>
      <TextField
        label={field.label}
        value={text}
        onChangeText={setText}
        onEndEditing={commit}
        onBlur={commit}
        keyboardType="decimal-pad"
        testID={`plan-field-${field.key}`}
      />
    </View>
  );
}

function goalIcon(goal: Goal) {
  return goal.kind === 'debt_payoff'
    ? 'credit-card'
    : goal.kind === 'purchase'
      ? 'home'
      : 'piggy-bank';
}

/** A goal: what is in it out of what it needs, the bar, and what it takes a month. */
function GoalRow({ goal, onPress }: { goal: Goal; onPress: () => void }) {
  const data = useFinance();
  const today = useToday();
  const { theme } = useUnistyles();
  const { progress, leftOut } = useMemo(
    () => goalStatus(goal, data.accounts, data.fxRates, monthOf(today)),
    [data.accounts, data.fxRates, goal, today],
  );
  const note = leftOutText(goal, leftOut);
  const month = goal.targetDate ? monthOf(goal.targetDate) : null;
  const by = month ? `By ${formatMonthShort(month)} ${month.slice(0, 4)}` : 'No date';
  return (
    <PressableRow
      onPress={onPress}
      pressHaptic="tap"
      accessibilityLabel={`Change goal ${goal.name}`}
      testID={`goal-edit-${goal.id}`}
    >
      <View style={styles.goal} testID={`goal-${goal.id}`}>
        <IconBadge icon={goalIcon(goal)} color={goal.color} />
        <View style={styles.goalBody}>
          <HStack gap="sm" align="baseline">
            <Text variant="bodyStrong" numberOfLines={1} style={styles.flex}>
              {goal.name}
            </Text>
            {progress ? (
              <Amount
                amount={progress.current}
                currency={goal.currency}
                format={{ cents: 'never' }}
              />
            ) : (
              <Text variant="bodyStrong" testID={`goal-unknown-${goal.id}`}>
                Unknown
              </Text>
            )}
          </HStack>
          {progress ? (
            <ProgressBar
              value={progress.fraction}
              color={progress.fraction >= 1 ? theme.colors.income : undefined}
              accessibilityLabel={`${goal.name} progress`}
            />
          ) : null}
          <HStack gap="sm" align="baseline">
            <HStack gap="xs" wrap style={styles.flex}>
              <Text
                variant="caption"
                tone={progress && progress.fraction >= 1 ? 'income' : 'muted'}
              >
                {progress && progress.fraction >= 1 ? 'Reached' : by}
              </Text>
              {progress && progress.monthlyNeeded !== null && progress.fraction < 1 ? (
                <>
                  <Text variant="caption" tone="muted">
                    ·
                  </Text>
                  <Amount
                    amount={progress.monthlyNeeded}
                    currency={goal.currency}
                    size="small"
                    align="left"
                    tone="muted"
                    format={{ cents: 'never' }}
                  />
                  <Text variant="caption" tone="muted">
                    a month
                  </Text>
                </>
              ) : null}
            </HStack>
            <HStack gap="xs">
              <Text variant="caption" tone="muted" numeric>
                {progress ? `${Math.round(progress.fraction * 100)}% of` : 'of'}
              </Text>
              <Amount
                amount={goal.targetAmount}
                currency={goal.currency}
                size="small"
                tone="muted"
                format={{ cents: 'never' }}
              />
            </HStack>
          </HStack>
          {note || !progress ? (
            <Text variant="caption" tone="muted" testID={`goal-left-out-${goal.id}`}>
              {progress ? note : `Progress is not known. ${note ?? ''}`.trim()}
            </Text>
          ) : null}
        </View>
      </View>
    </PressableRow>
  );
}

/** A name on the left and its amount on the right. */
function Fact({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <HStack justify="space-between" gap="md">
      <VStack flex={1} gap="xxs">
        <Text variant="body">{label}</Text>
        {note ? (
          <Text variant="caption" tone="muted">
            {note}
          </Text>
        ) : null}
      </VStack>
      {children}
    </HStack>
  );
}

/**
 * Planning: the age you could stop working, with the line that gets you there,
 * then goals, how likely it is, and the numbers it all rests on.
 */
export function PlanningScreen() {
  const data = useFinance();
  const display = useMoneyDisplay();
  // The sidebar lists this page, so there is nothing to go back to.
  const wide = useWide();
  const planning = usePlanning();
  const [basis, setBasis] = useState<'real' | 'nominal'>('real');
  // The goal sheet: a goal to change, or null for a new one; the whole value is null while closed.
  const [editing, setEditing] = useState<{ goal: Goal | null } | null>(null);
  const opened = useOpened(editing !== null);
  const currency = display.reportCurrency;

  const { startingSavings, savingsNoRate } = useMemo(() => {
    const investments = data.accounts.filter(
      (a) =>
        countsInNetWorth(a) &&
        classifyAccountType(a.type) === 'asset' &&
        (a.type === 'brokerage' || a.type === 'retirement' || a.type === 'crypto'),
    );
    const noRate = accountsWithoutRate(investments, planning.currency, data.fxRates);
    return {
      startingSavings: investments.reduce(
        (s, a) => s + (convertAmount(a.balance, a.currency, planning.currency, data.fxRates) ?? 0),
        0,
      ),
      savingsNoRate: noRate,
    };
  }, [data.accounts, data.fxRates, planning.currency]);

  const result = useMemo(
    () =>
      projectFire({
        currentSavings: startingSavings,
        monthlyContribution: planning.monthlyContribution,
        annualReturn: planning.annualReturn,
        inflation: planning.inflation,
        currentAge: planning.currentAge,
        retirementAge: planning.retirementAge,
        annualExpenses: planning.annualExpenses,
        withdrawalRate: planning.withdrawalRate,
      }),
    [startingSavings, planning],
  );

  const range = useMemo(
    () =>
      runMonteCarlo({
        currentSavings: startingSavings,
        monthlyContribution: planning.monthlyContribution,
        annualReturn: planning.annualReturn,
        inflation: planning.inflation,
        volatility: planning.volatility,
        currentAge: planning.currentAge,
        retirementAge: planning.retirementAge,
        target: result.target,
        years: Math.max(0, result.points.length - 1),
      }),
    [startingSavings, planning, result.target, result.points.length],
  );

  const toChart = (amount: number) =>
    toMajor(display.convert(amount, planning.currency, currency) ?? 0, currency);
  const series = result.points.map((p) => toChart(basis === 'real' ? p.real : p.nominal));
  const targetLine = result.points.map((p) =>
    toChart(basis === 'real' ? result.target : result.target * (1 + planning.inflation) ** p.year),
  );
  const toBasis = (real: number, year: number) =>
    toChart(basis === 'real' ? real : Math.round(real * (1 + planning.inflation) ** year));
  const first = result.points[0];
  const last = result.points[result.points.length - 1];

  const age = result.fireAge === null ? null : Math.ceil(result.fireAge);
  const late = age === null ? 0 : age - planning.retirementAge;
  const years = (n: number) => `${n} year${n === 1 ? '' : 's'}`;
  const status =
    age === null
      ? 'Out of reach with these numbers'
      : !result.onTrack
        ? `Off track: ${years(late)} after the ${planning.retirementAge} you want`
        : late < 0
          ? `On track: ${years(-late)} before the ${planning.retirementAge} you want`
          : 'On track: right when you want to';
  const ages = [`Age ${first?.age ?? ''}`, `Age ${last?.age ?? ''}`];

  return (
    <Screen
      title="Planning"
      back={wide ? undefined : '/accounts'}
      actions={<CurrencyChip />}
      testID="screen-planning"
    >
      <Hero
        label="You could stop working at"
        caption={
          <>
            <Text variant="label" tone={result.onTrack ? 'income' : 'pending'} testID="fire-status">
              {status}
            </Text>
            {result.onTrack ? null : (
              <HStack gap="xs" wrap>
                <Text variant="label" tone="muted">
                  Saving
                </Text>
                <Amount
                  amount={result.requiredMonthlyContribution}
                  currency={planning.currency}
                  size="small"
                  format={{ cents: 'never' }}
                />
                <Text variant="label" tone="muted">
                  {`a month gets you there by ${planning.retirementAge}`}
                </Text>
              </HStack>
            )}
          </>
        }
        footer={
          <>
            <HStack gap="lg">
              <LineKey line="solid" label="Your savings" />
              <LineKey line="dashed" label="What you need" />
            </HStack>
            <LineChart
              values={series}
              compare={targetLine}
              role="netWorth"
              baseline="zero"
              labels={ages}
              accessibilityLabel="Projected savings against the target"
              testID="fire-chart"
            />
            <SegmentedControl
              accessibilityLabel="Money basis"
              value={basis}
              onChange={setBasis}
              options={[
                { value: 'real', label: "Today's money" },
                { value: 'nominal', label: 'Future money' },
              ]}
            />
          </>
        }
      >
        <Text variant="amountHero" numeric testID="fire-age">
          {age === null ? 'Not yet' : String(age)}
        </Text>
      </Hero>

      <Columns
        main={
          <>
            <Section
              title="Goals"
              action="Add a goal"
              onAction={() => setEditing({ goal: null })}
              actionTestID="goal-add"
            >
              {data.goals.length === 0 ? (
                <Text variant="body" tone="muted" style={styles.empty} testID="goals-empty">
                  No goals yet. Add one with a target, a date if you have one, and the accounts that
                  count toward it.
                </Text>
              ) : (
                data.goals.map((g) => (
                  <GoalRow key={g.id} goal={g} onPress={() => setEditing({ goal: g })} />
                ))
              )}
            </Section>
            <Section title="Range of outcomes" padded testID="mc-card">
              <VStack gap="md">
                <HStack justify="space-between" gap="md">
                  <Text variant="body" tone="muted" style={styles.flex}>
                    {`Chance of getting there by ${planning.retirementAge}`}
                  </Text>
                  <Text variant="amountLarge" numeric testID="mc-chance">
                    {chanceText(range.chance)}
                  </Text>
                </HStack>
                <LineChart
                  values={range.p50.map(toBasis)}
                  band={{ low: range.p10.map(toBasis), high: range.p90.map(toBasis) }}
                  compare={targetLine}
                  role="netWorth"
                  area={false}
                  baseline="zero"
                  labels={ages}
                  accessibilityLabel={`Middle projection with the 10th to 90th percentile range, against the target. ${chanceText(range.chance)} chance of reaching the target by age ${planning.retirementAge}.`}
                  testID="mc-chart"
                />
                <Text variant="label" tone="muted">
                  {`At ${planning.retirementAge}, in today's money`}
                </Text>
                {(
                  [
                    ['p10', '1 in 10 end below'],
                    ['p50', 'Half end below'],
                    ['p90', '1 in 10 end above'],
                  ] as const
                ).map(([key, label]) => (
                  <Fact key={key} label={label}>
                    <Amount
                      amount={range.atRetirement[key]}
                      currency={planning.currency}
                      format={{ cents: 'never' }}
                      testID={`mc-${key}`}
                    />
                  </Fact>
                ))}
                <Text variant="caption" tone="muted" testID="mc-note">
                  {`An estimate, not a promise. ${MONTE_CARLO_RUNS.toLocaleString('en-US')} simulated markets, each year drawn around a ${pctText(planning.annualReturn)} return with ${pctText(planning.volatility)} swings, less ${pctText(planning.inflation)} inflation. Real markets can do worse than any of them. The shaded band holds the middle 8 in 10 runs; the dashed line is the target.`}
                </Text>
              </VStack>
            </Section>
          </>
        }
        side={
          <>
            <Section title="How it adds up" padded>
              <VStack gap="md">
                <Fact
                  label="What you need"
                  note={`Enough to spend ${pctText(planning.withdrawalRate)} of it a year`}
                >
                  <Amount
                    amount={result.target}
                    currency={planning.currency}
                    format={{ cents: 'never' }}
                    testID="fire-target"
                  />
                </Fact>
                <Fact label={`What you'd have at ${planning.retirementAge}`}>
                  <Amount
                    amount={result.balanceAtRetirement}
                    currency={planning.currency}
                    format={{ cents: 'never' }}
                    testID="fire-at-retirement"
                  />
                </Fact>
                <Fact label="Spending that would cover" note="A year, in today's money">
                  <Amount
                    amount={result.sustainableIncome}
                    currency={planning.currency}
                    format={{ cents: 'never' }}
                  />
                </Fact>
                <Fact label="Invested today">
                  <Amount
                    amount={startingSavings}
                    currency={planning.currency}
                    format={{ cents: 'never' }}
                  />
                </Fact>
                {savingsNoRate.length > 0 ? (
                  <Text variant="caption" tone="muted" testID="plan-no-rate">
                    {noRateText(savingsNoRate, planning.currency)}
                  </Text>
                ) : null}
              </VStack>
            </Section>
            <Section title="Assumptions" padded foot="Change a number and the page follows.">
              <View style={styles.fields}>
                {FIELDS.map((f) => (
                  <AssumptionField key={f.key} field={f} planning={planning} />
                ))}
              </View>
            </Section>
          </>
        }
      />
      {opened ? (
        <GoalSheet
          goal={editing?.goal ?? null}
          visible={editing !== null}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  flex: { flex: 1 },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.md },
  // Two to a row; amounts of money have longer names, so they get a row each.
  field: (money: boolean) => ({ flexGrow: 1, flexBasis: money ? '100%' : '40%' }),
  goal: {
    flexDirection: 'row',
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
  },
  goalBody: { flex: 1, minWidth: 0, gap: theme.space.xs },
  empty: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
}));
