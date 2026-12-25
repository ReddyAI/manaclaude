import { useMemo, useState } from 'react';
import {
  convertAmount,
  formatMoney,
  formatMonth,
  fromMajor,
  parseMoneyInput,
  toMajor,
  type CurrencyCode,
  type DebtOrder,
  type MinorUnits,
} from '@manaclaude/shared';
import { Card } from '../../design/components/Card';
import { ChipRow } from '../../design/components/ChipRow';
import { LineChart } from '../../design/components/charts/Charts';
import { LineKey } from '../../design/components/charts/LineKey';
import { Columns } from '../../design/components/Columns';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { Avatar, EmptyState } from '../../design/components/Decor';
import { FormGroup } from '../../design/components/Form';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { isBalanceUnknown } from '../../data/manualBalance';
import { useDebts, type Debt } from '../../data/debts';
import { useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinanceSelector } from '../../data/store';
import { ACCOUNT_COLOR } from '../accounts/accountTypes';
import { Amount, DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { noRateText } from '../networth/leftOut';
import { setDebtPlan } from './actions';
import { DebtTermsSheet } from './DebtTermsSheet';
import { dueText, rateText } from './debtText';
import { monthsText, payoffMonth, planPayoff, sortDebts, type DebtLists } from './payoff';

/** Amounts to try with one tap, in whole units. */
const TRY: Record<string, readonly number[]> = {
  USD: [50, 100, 250, 500],
  INR: [2_000, 5_000, 10_000, 25_000],
};
/** The longest stretch the chart shows, in months. */
const CHART_MONTHS = 360;

/**
 * /networth/debts: what you owe on cards and loans, when each is due, and how
 * long it all takes to pay off with some money on top of the minimums.
 */
export function DebtsScreen() {
  const debts = useDebts();
  const display = useMoneyDisplay();
  const rates = useFinanceSelector((d) => d.fxRates);
  const today = useToday();
  const currency = display.reportCurrency;
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const pick = (id: string) => {
    setPicked(id);
    setEditing(true);
  };

  const { lists, owed, interest, names } = useMemo(() => {
    const known = debts.filter((d) => !isBalanceUnknown(d.account));
    const into = (cur: CurrencyCode) => (amount: MinorUnits, from: CurrencyCode) =>
      convertAmount(amount, from, cur, rates);
    const sorted = sortDebts(known, into(currency));
    return {
      lists: sorted,
      owed: display.dual((cur) =>
        known.reduce(
          (s, { account: a }) => s + Math.max(0, into(cur)(a.balance, a.currency) ?? 0),
          0,
        ),
      ),
      interest: Math.round(sorted.planned.reduce((s, d) => s + (d.balance * d.rate) / 1200, 0)),
      names: new Map(debts.map((d) => [d.account.id, d.account.name])),
    };
  }, [debts, display, rates, currency]);

  const sheet = debts.find((d) => d.account.id === picked);
  const value = (d: Debt) => display.convert(d.account.balance, d.account.currency, currency) ?? 0;
  const noRate = noRateText(
    lists.noRate.map((d) => d.account),
    currency,
  );

  return (
    <Screen
      title="Cards and loans"
      back="/networth"
      backLabel="Back to net worth"
      actions={<CurrencyChip />}
      testID="screen-debts"
    >
      {debts.length === 0 ? (
        <Card>
          <EmptyState
            icon="credit-card"
            title="No cards or loans"
            message="A credit card or a loan you add on Accounts shows up here with its due date."
            testID="debts-empty"
          />
        </Card>
      ) : (
        <>
          <Hero
            label="Owed"
            caption={
              interest > 0 ? (
                <Text variant="label" tone="muted" numeric testID="debts-interest">
                  {`About ${formatMoney(interest, currency, { cents: 'never' })} of interest a month`}
                </Text>
              ) : undefined
            }
          >
            <DualAmount
              {...pickDual(display, owed, (v) => v)}
              size="hero"
              align="left"
              format={{ cents: 'never' }}
              testID="debts-total"
            />
          </Hero>
          {noRate ? (
            <Text variant="caption" tone="muted" testID="debts-no-rate">
              {noRate}
            </Text>
          ) : null}
          <Columns
            sideFirst
            side={
              <Section title="Each of them" testID="debts-list">
                {[...debts]
                  .sort((a, b) => value(b) - value(a))
                  .map((d) => (
                    <DebtRow key={d.account.id} debt={d} onPress={() => pick(d.account.id)} />
                  ))}
              </Section>
            }
            main={<PlanSection lists={lists} currency={currency} names={names} today={today} />}
          />
        </>
      )}
      {sheet ? (
        <DebtTermsSheet
          key={sheet.account.id}
          debt={sheet}
          visible={editing}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </Screen>
  );
}

function DebtRow({ debt, onPress }: { debt: Debt; onPress: () => void }) {
  const { account, facts, terms } = debt;
  const today = useToday();
  const due = dueText(debt, today);
  const missing = [
    facts.rate === null ? 'rate' : null,
    facts.minimum === null ? 'smallest payment' : null,
  ].filter((x) => x !== null);
  const lines = [
    [
      facts.rate === null ? null : rateText(facts.rate),
      facts.minimum === null
        ? null
        : `at least ${formatMoney(facts.minimum, account.currency, { cents: 'auto' })}`,
      due ? `due ${due}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    terms.paidInFull
      ? 'Paid in full each month'
      : missing.length > 0 && account.balance > 0
        ? `Add its ${missing.join(' and ')}`
        : null,
  ].filter(Boolean);
  return (
    <ListRow
      title={account.name}
      subtitle={lines.join('\n')}
      subtitleLines={3}
      leading={
        <Avatar
          label={account.institutionName ?? account.name}
          color={ACCOUNT_COLOR[account.type]}
        />
      }
      trailing={
        isBalanceUnknown(account) ? (
          <Text variant="caption" tone="muted">
            Balance unknown
          </Text>
        ) : (
          <Amount amount={account.balance} currency={account.currency} format={{ cents: 'auto' }} />
        )
      }
      onPress={onPress}
      testID={`debt-${account.id}`}
    />
  );
}

const ORDER: { value: DebtOrder; label: string }[] = [
  { value: 'rate', label: 'Highest interest' },
  { value: 'balance', label: 'Smallest debt' },
];

/** What happens with some money on top each month: the date, the interest and the line. */
function PlanSection({
  lists,
  currency,
  names,
  today,
}: {
  lists: DebtLists;
  currency: CurrencyCode;
  names: ReadonlyMap<string, string>;
  today: string;
}) {
  const saved = useSettings().debtPlan;
  const rates = useFinanceSelector((d) => d.fxRates);
  const order = saved?.order ?? 'rate';
  /** While you type, before it is kept. */
  const [typed, setTyped] = useState<MinorUnits | null>(null);
  const kept = saved
    ? (convertAmount(saved.extra.amount, saved.extra.currency, currency, rates) ?? 0)
    : 0;
  const extra = typed ?? kept;
  const { planned } = lists;
  const p = useMemo(
    () => planPayoff(planned, { extra, order }, today),
    [planned, extra, order, today],
  );
  const whole = (amount: MinorUnits) => formatMoney(amount, currency, { cents: 'never' });
  const save = (amount: MinorUnits, next = order) => {
    setTyped(null);
    setDebtPlan({ extra: { amount, currency }, order: next });
  };
  const leftOut = [...lists.unknown, ...lists.noRate].map((d) => d.account.name);

  if (planned.length === 0)
    return (
      <Section title="Pay it off" padded testID="payoff">
        <Text variant="body" tone="muted" testID="payoff-empty">
          {lists.unknown.length > 0
            ? 'Add the rate and the smallest payment of a card or loan, and you see here when it is gone and what some money on top saves.'
            : 'Nothing here costs you interest right now.'}
        </Text>
      </Section>
    );

  const { plan, least } = p;
  const aMonth = planned.reduce((s, d) => s + d.minimum, extra);
  const longest =
    plan.months === null
      ? CHART_MONTHS / 3
      : Math.max(plan.months, least.months ?? plan.months * 2);
  const shown = Math.min(longest, CHART_MONTHS) + 1;
  const differs = least.interest !== plan.interest || least.months !== plan.months;
  const sooner = plan.months !== null && least.months !== null ? least.months - plan.months : 0;
  const saves = least.months === null ? 0 : least.interest - plan.interest;

  return (
    <>
      <Section title="Pay it off" padded testID="payoff">
        <VStack gap="lg">
          <VStack gap="xs">
            <Text variant="title" numeric testID="payoff-when">
              {plan.months === null
                ? 'Never, at these payments'
                : `Debt free in ${formatMonth(payoffMonth(plan.months, today))}`}
            </Text>
            <Text variant="body" tone="muted" numeric testID="payoff-cost">
              {plan.months === null
                ? `You pay ${whole(aMonth)} a month, and the interest eats it up. Try more on top.`
                : `${monthsText(plan.months)} of ${whole(aMonth)}, ${whole(plan.interest)} of it in interest.`}
            </Text>
            {plan.months !== null && differs ? (
              <Text variant="body" tone="income" numeric testID="payoff-saves">
                {least.months === null
                  ? 'Paying only the minimums, you would never be done.'
                  : `${[
                      saves > 0 ? `${whole(saves)} less interest` : null,
                      sooner > 0 ? `${monthsText(sooner)} sooner` : null,
                    ]
                      .filter(Boolean)
                      .join(' and ')} than with only the minimums.`}
              </Text>
            ) : null}
          </VStack>
          <LineChart
            values={plan.owed.slice(0, shown)}
            compare={differs ? least.owed.slice(0, shown) : undefined}
            slots={shown}
            role="netWorth"
            height="small"
            baseline="zero"
            labels={['Now', formatMonth(payoffMonth(shown - 1, today))]}
            accessibilityLabel="What you owe, month by month"
            testID="payoff-chart"
          />
          {differs ? (
            <HStack gap="lg" wrap>
              <LineKey line="solid" label="Your plan" />
              <LineKey line="dashed" label="Only the minimums" />
            </HStack>
          ) : null}
          <FormGroup label="Extra each month, on top of the minimums">
            <ChipRow inset="card" accessibilityLabel="Extra each month">
              {[0, ...(TRY[currency] ?? TRY.USD!)].map((units) => {
                const amount = fromMajor(units, currency);
                return (
                  <Chip
                    key={units}
                    label={units === 0 ? 'None' : whole(amount)}
                    selected={extra === amount}
                    onPress={() => save(amount)}
                  />
                );
              })}
            </ChipRow>
            <ExtraField
              key={`${kept}|${currency}`}
              kept={kept}
              currency={currency}
              onType={setTyped}
              onDone={() => typed !== null && save(typed)}
            />
          </FormGroup>
          {planned.length > 1 ? (
            <FormGroup
              label="The extra goes first to"
              note={
                order === 'rate'
                  ? 'This way costs the least.'
                  : p.orderCosts > 0
                    ? `Fewer bills sooner, for ${whole(p.orderCosts)} more interest.`
                    : 'Fewer bills sooner, at the same cost.'
              }
              noteTestID="payoff-order-note"
            >
              <SegmentedControl
                accessibilityLabel="What gets the extra first"
                value={order}
                onChange={(next) => save(extra, next)}
                options={ORDER}
              />
            </FormGroup>
          ) : null}
          <Text variant="caption" tone="muted" testID="payoff-notes">
            {[
              "Goes by today's balances, rates and minimums, with nothing new charged.",
              planned.length > 1 ? 'Once one is gone, what it took goes to the next.' : null,
              lists.inFull.length > 0 ? 'Cards you pay in full are left out.' : null,
              leftOut.length > 0 ? `Not counted yet: ${leftOut.join(', ')}.` : null,
            ]
              .filter(Boolean)
              .join(' ')}
          </Text>
        </VStack>
      </Section>
      {p.steps.length > 1 ? (
        <Section title="In this order" testID="payoff-steps">
          {p.steps.map((s, i) => (
            <ListRow
              key={s.id}
              title={names.get(s.id) ?? s.id}
              subtitle={s.month ? `Gone in ${formatMonth(s.month)}` : 'Never, at these payments'}
              leading={<Avatar label={String(i + 1)} />}
              testID={`payoff-step-${s.id}`}
            />
          ))}
        </Section>
      ) : null}
    </>
  );
}

function ExtraField({
  kept,
  currency,
  onType,
  onDone,
}: {
  kept: MinorUnits;
  currency: CurrencyCode;
  onType: (amount: MinorUnits | null) => void;
  onDone: () => void;
}) {
  const [text, setText] = useState(kept > 0 ? String(toMajor(kept, currency)) : '');
  const amount = text.trim() === '' ? 0 : parseMoneyInput(text, currency);
  const wrong = amount === null || amount < 0;
  return (
    <TextField
      value={text}
      onChangeText={(value) => {
        setText(value);
        const next = value.trim() === '' ? 0 : parseMoneyInput(value, currency);
        onType(next !== null && next >= 0 ? next : null);
      }}
      onEndEditing={onDone}
      onBlur={onDone}
      keyboardType="decimal-pad"
      placeholder="Another amount"
      accessibilityLabel={`Extra each month in ${currency}`}
      error={wrong ? 'Enter an amount like 150' : undefined}
      testID="payoff-extra"
    />
  );
}
