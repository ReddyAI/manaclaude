import { useMemo, useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import {
  PER_MONTH,
  PER_YEAR,
  convertAmount,
  expectedCharges,
  firstDayOfMonth,
  formatComingDate,
  formatMoney,
  formatMonth,
  formatShortDate,
  monthOf,
  priceIncrease,
  summarizeSpending,
  withMoneyBack,
  type RecurringItem,
  type SubscriptionDecision,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Columns, useWide } from '../../design/components/Columns';
import { Badge, ProgressBar, type BadgeTone } from '../../design/components/Controls';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { PressableRow } from '../../design/components/PressableRow';
import { PressableScale } from '../../design/components/PressableScale';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useBills } from '../../data/bills';
import { useDebts } from '../../data/debts';
import { useLookups, useToday } from '../../data/selectors';
import { updateSettings, useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { goTo } from '../../navigation/navigate';
import { Amount, DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { skippedItemsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { DebtsDue } from '../debts/DebtsDue';
import { BillAmount } from '../sharing/BillAmount';
import { useBillParts } from '../sharing/useBillParts';
import { editRecurring, setDecision, setRecurringStatus } from './actions';
import { AddRecurringSheet } from './AddRecurringSheet';
import { BeforePayday } from './BeforePayday';
import { newestByAccount, nextAfter, paidSince, stopped, whenLabel } from './billFacts';
import { DueCalendar } from './DueCalendar';
import { FREQUENCY_LABEL } from './recurringEdit';
import {
  chunk,
  daysLeftInMonth,
  gridColumns,
  groupByDue,
  type DueGroupId,
  type ListedBill,
} from './recurringGroups';

const DECISION: Record<SubscriptionDecision, { label: string; tone: BadgeTone }> = {
  keep: { label: 'Keep', tone: 'income' },
  cancel: { label: 'Cancel', tone: 'danger' },
  review: { label: 'Review', tone: 'pending' },
};

const openBill = (id: string) => goTo(`/recurring/${id}`);

/**
 * Recurring bills, subscriptions and income: what is left to pay this month,
 * the next weeks on a calendar, price rises and keep-or-cancel questions
 * answered in place, then everything by what is due, paid and still to come.
 * Each one opens a page of its own.
 */
export function RecurringScreen() {
  const data = useFinance();
  const { items: recurring, charges } = useBills();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const parts = useBillParts();
  const debts = useDebts();
  const view = useSettings().recurringView ?? 'list';
  const { width } = useWindowDimensions();
  const wide = useWide();
  const columns = gridColumns(width);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const m = useMemo(() => {
    const active = recurring.filter((r) => r.status === 'active');
    const start = firstDayOfMonth(monthOf(today));
    // What a bill costs you: your part of one you share.
    const cost = (r: RecurringItem) => -(parts.get(r.id) ?? r.expectedAmount);
    const monthlyOut = display.dual((cur) =>
      Math.round(
        active
          .filter((r) => r.expectedAmount < 0)
          .reduce(
            (s, r) =>
              s +
              (convertAmount(cost(r), r.currency, cur, data.fxRates) ?? 0) * PER_MONTH[r.frequency],
            0,
          ),
      ),
    );
    // Every charge left this month, so weekly items count each time they fall due.
    const upcoming = expectedCharges(active, today, daysLeftInMonth(today)).filter(
      (u) => u.item.kind !== 'income',
    );
    // What this month's bills and subscriptions have taken so far, by the reports' rules.
    const taken = new Set(
      recurring
        .filter((r) => r.kind !== 'income')
        .flatMap((r) => (charges.get(r.id) ?? []).filter((t) => t.date >= start).map((t) => t.id)),
    );
    const paid = summarizeSpending(
      withMoneyBack(
        data.transactions.filter(
          (t) => taken.has(t.id) || (t.splitParentId !== null && taken.has(t.splitParentId)),
        ),
        lookups.moneyBack.credits,
        lookups.treatment,
      ),
      lookups.treatment,
      { from: start, to: today, currency: display.reportCurrency, rates: data.fxRates },
    ).spending;
    const dueTotal = display.dual((cur) =>
      upcoming.reduce(
        (s, u) => s + (convertAmount(cost(u.item), u.item.currency, cur, data.fxRates) ?? 0),
        0,
      ),
    );
    const noRate = active.filter(
      (r) =>
        r.kind !== 'income' &&
        convertAmount(r.expectedAmount, r.currency, display.reportCurrency, data.fxRates) === null,
    );
    const increases = active
      .map((r) => ({ r, inc: priceIncrease(r) }))
      .filter((x): x is { r: RecurringItem; inc: NonNullable<typeof x.inc> } => x.inc !== null);
    const quiet = stopped(active, newestByAccount(data.transactions), today);
    const isQuiet = new Set(quiet.map((r) => r.id));
    return {
      bills: active.filter((r) => r.kind === 'bill').length,
      subscriptions: active.filter((r) => r.kind === 'subscription').length,
      paused: recurring
        .filter((r) => r.status === 'paused')
        .sort((a, b) => a.name.localeCompare(b.name)),
      archived: recurring.filter((r) => r.status === 'cancelled'),
      groups: groupByDue(active, paidSince(active, charges, start), isQuiet, today),
      monthlyOut,
      dueTotal,
      paid,
      noRateText: skippedItemsText(noRate, display.reportCurrency),
      increases,
      quiet,
      toReview: active.filter(
        (r) => r.kind === 'subscription' && r.decision === 'review' && !isQuiet.has(r.id),
      ),
    };
  }, [recurring, charges, data.transactions, data.fxRates, lookups, display, parts, today]);

  const iconOf = (r: RecurringItem) => {
    const cat = r.categoryId ? lookups.categoriesById.get(r.categoryId) : undefined;
    return { icon: cat?.icon ?? ('repeat' as const), color: cat?.color ?? ('c1' as const) };
  };
  // "Keep" is the quiet answer; only the ones that need something get a badge.
  const badge = (r: RecurringItem) =>
    r.decision && r.decision !== 'keep' ? (
      <Badge label={DECISION[r.decision].label} tone={DECISION[r.decision].tone} align="end" />
    ) : null;

  /** When it is due, or when it went through and is due again. */
  const when = ({ item, charges: paid, twice }: ListedBill): string => {
    const last = paid?.[0];
    if (!last) return whenLabel(item, today);
    const went = item.expectedAmount > 0 ? 'Arrived' : 'Paid';
    return [
      paid.length > 1
        ? `${went} ${paid.length} times`
        : `${went} ${formatShortDate(last.date, today)}`,
      twice || !item.nextDueDate ? null : `next ${formatComingDate(item.nextDueDate, today)}`,
    ]
      .filter(Boolean)
      .join(', ');
  };
  const amountOf = ({ item, charges: paid }: ListedBill, align?: 'left') => (
    <BillAmount
      item={item}
      amount={paid?.reduce((s, t) => s + t.amount, 0)}
      mine={paid ? undefined : parts.get(item.id)}
      align={align}
    />
  );
  const idOf = ({ item, twice }: ListedBill) => `${twice ? 'paid' : 'recurring'}-${item.id}`;

  const row = (bill: ListedBill) => {
    const r = bill.item;
    return (
      <ListRow
        key={r.id}
        title={r.name}
        subtitle={
          bill.charges
            ? when(bill)
            : `${when(bill)} · ${FREQUENCY_LABEL[r.frequency].toLowerCase()}${r.isVariable ? ' · varies' : ''}`
        }
        leading={<IconBadge {...iconOf(r)} />}
        onPress={() => openBill(r.id)}
        trailing={
          <VStack align="flex-end" gap="xxs">
            {amountOf(bill)}
            {bill.charges ? null : badge(r)}
          </VStack>
        }
        testID={idOf(bill)}
      />
    );
  };

  const cell = (bill: ListedBill) => {
    const r = bill.item;
    return (
      <PressableScale
        key={r.id}
        onPress={() => openBill(r.id)}
        accessibilityLabel={`${r.name}, ${when(bill)}`}
        containerStyle={styles.cell}
        style={styles.tile}
        testID={idOf(bill)}
      >
        <HStack justify="space-between" align="center">
          <IconBadge {...iconOf(r)} size="sm" />
          {bill.charges ? null : badge(r)}
        </HStack>
        <Text variant="bodyStrong" numberOfLines={1}>
          {r.name}
        </Text>
        {amountOf(bill, 'left')}
        <Text variant="caption" tone="muted" numberOfLines={1}>
          {`${when(bill)}${r.isVariable && !bill.charges ? ' · varies' : ''}`}
        </Text>
      </PressableScale>
    );
  };

  const items = (list: ListedBill[]) =>
    view === 'grid' ? (
      <View style={styles.grid} testID="recurring-grid">
        {chunk(list, columns).map((rowItems, i) => (
          <View key={i} style={styles.gridRow}>
            {rowItems.map(cell)}
            {Array.from({ length: columns - rowItems.length }, (_, j) => (
              <View key={`pad-${j}`} style={styles.cell} />
            ))}
          </View>
        ))}
      </View>
    ) : (
      list.map(row)
    );

  const yearly = (r: RecurringItem) =>
    Math.abs((parts.get(r.id) ?? r.expectedAmount) * PER_YEAR[r.frequency]);
  const money = (v: number, c = display.reportCurrency) => formatMoney(v, c, { cents: 'never' });
  const otherView = view === 'list' ? 'grid' : 'list';
  const empty = m.groups.length === 0;

  const totalOf: Partial<Record<DueGroupId, ReactNode>> = {
    this_month: (
      <DualAmount
        {...pickDual(display, m.dueTotal, (v) => v)}
        size="small"
        tone="muted"
        format={{ cents: 'never' }}
        testID="recurring-due-total"
      />
    ),
    paid: (
      <MoneyText
        amount={m.paid}
        currency={display.reportCurrency}
        size="small"
        tone="muted"
        format={{ cents: 'never' }}
        testID="recurring-paid-total"
      />
    ),
  };

  const worthALook =
    m.quiet.length + m.increases.length + m.toReview.length > 0 ? (
      <Section title="Worth a look" testID="recurring-worth-a-look">
        {m.quiet.map((r) => (
          <View key={r.id} style={styles.look} testID={`quiet-${r.id}`}>
            <IconBadge {...iconOf(r)} />
            <VStack flex={1} gap="xxs">
              <Text variant="bodyStrong" numberOfLines={2}>
                {r.kind === 'subscription' ? `Did you cancel ${r.name}?` : `Has ${r.name} ended?`}
              </Text>
              <Text variant="caption" tone="muted">
                {`Nothing since ${formatShortDate(r.lastDate!, today)}`}
              </Text>
            </VStack>
            <Button
              label="No"
              size="sm"
              variant="ghost"
              accessibilityLabel={`${r.name} is still running`}
              onPress={() => {
                haptic('confirm');
                editRecurring(r.id, { nextDueDate: nextAfter(r, today) });
              }}
              testID={`quiet-no-${r.id}`}
            />
            <Button
              label="Yes"
              size="sm"
              variant="secondary"
              accessibilityLabel={`${r.name} has ended`}
              onPress={() => {
                haptic('confirm');
                setRecurringStatus(r.id, 'cancelled');
              }}
              testID={`quiet-yes-${r.id}`}
            />
          </View>
        ))}
        {m.increases.map(({ r, inc }) => (
          <PressableRow
            key={r.id}
            onPress={() => openBill(r.id)}
            pressHaptic="tap"
            accessibilityLabel={`${r.name} went up`}
            style={styles.look}
          >
            <IconBadge icon="trending-up" color="c2" />
            <VStack flex={1} gap="xxs">
              <Text
                variant="bodyStrong"
                testID={`increase-${r.id}`}
              >{`${r.name} went up ${Math.round(inc.pct * 100)}%`}</Text>
              <Text variant="caption" tone="muted" numeric>
                {`${formatMoney(inc.from, r.currency)} to ${formatMoney(inc.to, r.currency)} since ${formatShortDate(inc.since, today)}, about ${money(inc.yearlyImpact, r.currency)} more a year`}
              </Text>
            </VStack>
          </PressableRow>
        ))}
        {m.toReview.map((r) => (
          <View key={r.id} style={styles.look} testID={`decide-${r.id}`}>
            <IconBadge {...iconOf(r)} />
            <VStack flex={1} gap="xxs">
              <Text variant="bodyStrong" numberOfLines={1}>{`Keep ${r.name}?`}</Text>
              <Text variant="caption" tone="muted" numeric>
                {`${money(yearly(r), r.currency)} a year${parts.has(r.id) ? ', your part' : ''}`}
              </Text>
            </VStack>
            <Button
              label="Cancel it"
              size="sm"
              variant="ghost"
              accessibilityLabel={`Cancel ${r.name}`}
              onPress={() => {
                haptic('confirm');
                setDecision(r.id, 'cancel');
                openBill(r.id);
              }}
              testID={`decide-cancel-${r.id}`}
            />
            <Button
              label="Keep"
              size="sm"
              variant="secondary"
              accessibilityLabel={`Keep ${r.name}`}
              onPress={() => {
                haptic('confirm');
                setDecision(r.id, 'keep');
              }}
              testID={`decide-keep-${r.id}`}
            />
          </View>
        ))}
      </Section>
    ) : null;

  const lists = (
    <>
      {empty ? (
        <Card>
          <EmptyState
            icon="repeat"
            title="No bills or subscriptions yet"
            message="Your backend finds them in your transactions every night. Settings, AI, Run AI jobs now looks right away. You can also add one by hand with the plus above."
            testID="recurring-empty"
          />
        </Card>
      ) : null}
      {m.groups.map((g) => (
        <Section
          key={g.id}
          title={g.title}
          trailing={totalOf[g.id]}
          testID={`recurring-group-${g.id}`}
        >
          {g.kinds.map((k) => (
            <View key={k.kind} testID={`recurring-group-${g.id}-${k.kind}`}>
              <Text variant="caption" tone="muted" style={styles.kind}>
                {k.title}
              </Text>
              {items(k.bills)}
            </View>
          ))}
        </Section>
      ))}
      <DebtsDue debts={debts} />
      {m.paused.length > 0 ? (
        <Section title="Paused">
          {m.paused.map((r) => (
            <ListRow
              key={r.id}
              title={r.name}
              subtitle={`Paused · ${FREQUENCY_LABEL[r.frequency].toLowerCase()}`}
              leading={<IconBadge icon="clock" color="c3" />}
              dimmed
              onPress={() => openBill(r.id)}
              trailing={<Amount amount={r.expectedAmount} currency={r.currency} />}
              testID={`recurring-${r.id}`}
            />
          ))}
        </Section>
      ) : null}
      {m.archived.length > 0 ? (
        <Section
          title={`Archived (${m.archived.length})`}
          expanded={showArchived}
          onToggle={() => setShowArchived((v) => !v)}
          titleLabel={showArchived ? 'Hide archived' : 'Show archived'}
          titleTestID="recurring-archived-toggle"
        >
          {m.archived.map((r) => (
            <ListRow
              key={r.id}
              title={r.name}
              subtitle={r.kind === 'subscription' ? 'Cancelled' : 'Archived'}
              leading={<IconBadge {...iconOf(r)} />}
              dimmed
              onPress={() => openBill(r.id)}
              trailing={<Amount amount={r.expectedAmount} currency={r.currency} />}
              testID={`recurring-${r.id}`}
            />
          ))}
        </Section>
      ) : null}
    </>
  );
  const calendar = empty ? null : <DueCalendar weeks={wide ? 5 : 2} onOpen={openBill} />;

  return (
    <Screen
      title="Recurring"
      tab="recurring"
      actions={
        <>
          <CurrencyChip />
          <IconButton
            icon={otherView === 'grid' ? 'layout-dashboard' : 'list'}
            accessibilityLabel={otherView === 'grid' ? 'Show as a grid' : 'Show as a list'}
            onPress={() => updateSettings({ recurringView: otherView })}
            testID={`recurring-view-${otherView}`}
          />
          <IconButton
            icon="plus"
            accessibilityLabel="Add a bill or subscription"
            onPress={() => setAdding(true)}
            testID="recurring-add"
          />
        </>
      }
      testID="screen-recurring"
    >
      <Hero
        label={`Left to pay in ${formatMonth(monthOf(today)).split(' ')[0]}`}
        caption={
          <VStack gap="xxs">
            <Text variant="label" tone="muted" numeric>
              {`${money(m.paid)} paid so far`}
            </Text>
            <HStack gap="xs" wrap>
              <DualAmount
                {...pickDual(display, m.monthlyOut, (v) => v)}
                size="small"
                tone="muted"
                align="left"
                format={{ cents: 'never' }}
                testID="recurring-monthly"
              />
              <Text variant="caption" tone="muted">
                {`in a usual month, ${m.bills} bills and ${m.subscriptions} subscriptions`}
              </Text>
            </HStack>
            {m.noRateText ? (
              <Text variant="caption" tone="muted" testID="recurring-no-rate">
                {m.noRateText}
              </Text>
            ) : null}
          </VStack>
        }
        footer={
          m.paid + m.dueTotal.main > 0 ? (
            <ProgressBar
              value={m.paid / (m.paid + m.dueTotal.main)}
              accessibilityLabel="Share of this month's bills paid"
            />
          ) : undefined
        }
      >
        <DualAmount
          {...pickDual(display, m.dueTotal, (v) => v)}
          size="hero"
          align="left"
          format={{ cents: 'never' }}
          testID="recurring-left"
        />
      </Hero>
      <AddRecurringSheet visible={adding} onClose={() => setAdding(false)} />

      {empty ? (
        <>
          {worthALook}
          {lists}
        </>
      ) : (
        <Columns
          main={lists}
          side={
            <>
              {worthALook}
              <BeforePayday />
              {calendar}
            </>
          }
          sideFirst
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create((theme) => ({
  kind: {
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.sm,
    paddingBottom: theme.space.xs,
  },
  look: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
  grid: { gap: theme.space.sm, paddingHorizontal: theme.space.lg, paddingBottom: theme.space.sm },
  gridRow: { flexDirection: 'row', gap: theme.space.sm },
  cell: { flex: 1, minWidth: 0 },
  tile: {
    flex: 1,
    gap: theme.space.xs,
    padding: theme.space.md,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.fill,
  },
}));
