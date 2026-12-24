import { useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import {
  PER_MONTH,
  convertAmount,
  daysBetween,
  firstDayOfMonth,
  formatMoney,
  formatMonth,
  formatComingDate,
  formatShortDate,
  monthlyEquivalent,
  monthOf,
  priceIncrease,
  summarizeSpending,
  upcomingCharges,
  type RecurringItem,
  type SubscriptionDecision,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Columns, useWide } from '../../design/components/Columns';
import {
  Badge,
  ProgressBar,
  SegmentedControl,
  type BadgeTone,
} from '../../design/components/Controls';
import { Banner, EmptyState, IconBadge } from '../../design/components/Decor';
import { Hero } from '../../design/components/Hero';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { PressableRow } from '../../design/components/PressableRow';
import { PressableScale } from '../../design/components/PressableScale';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { canSaveToBackend } from '../../data/backend/sync';
import { useLookups, useToday } from '../../data/selectors';
import { updateSettings, useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { Amount, DualAmount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { skippedItemsText } from '../currency/missingRates';
import { pickDual, useMoneyDisplay } from '../currency/useMoneyDisplay';
import { deleteRecurring, dropRecurringFromData, setDecision, setRecurringStatus } from './actions';
import { AddRecurringSheet } from './AddRecurringSheet';
import { DueCalendar } from './DueCalendar';
import { FREQUENCY_LABEL } from './recurringEdit';
import { chunk, daysLeftInMonth, groupByDue, gridColumns } from './recurringGroups';

/** Deleting an item added by hand: a second tap confirms; a lost answer can be sent again. */
type DeleteStep =
  | { id: string; step: 'confirm' | 'sending' | 'unsure' }
  | { id: string; step: 'problem'; text: string };

const DECISION: Record<SubscriptionDecision, { label: string; tone: BadgeTone }> = {
  keep: { label: 'Keep', tone: 'income' },
  cancel: { label: 'Cancel', tone: 'danger' },
  review: { label: 'Review', tone: 'pending' },
};

function whenLabel(date: string | null, today: string): string {
  if (!date) return 'Not scheduled';
  const due = daysBetween(today, date);
  if (due === 0) return 'Today';
  if (due === 1) return 'Tomorrow';
  return formatComingDate(date, today);
}

/**
 * Recurring bills, subscriptions and income: what is left to pay this month,
 * the next weeks on a calendar, price rises and keep-or-cancel questions
 * answered in place, then everything by when it is due.
 */
export function RecurringScreen() {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const view = useSettings().recurringView ?? 'list';
  const { width } = useWindowDimensions();
  const wide = useWide();
  const columns = gridColumns(width);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = data.recurring.find((r) => r.id === selectedId) ?? null;
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [del, setDel] = useState<DeleteStep | null>(null);
  const deleting = useRef(false);
  const select = (id: string | null) => {
    setSelectedId(id);
    setDel(null);
  };

  const remove = async (item: RecurringItem) => {
    if (deleting.current) return;
    const mine = del?.id === item.id ? del : null;
    if (!mine || mine.step === 'problem') {
      setDel({ id: item.id, step: 'confirm' });
      return;
    }
    deleting.current = true;
    setDel({ id: item.id, step: 'sending' });
    try {
      if (canSaveToBackend()) await deleteRecurring(item.id);
      dropRecurringFromData(item.id);
      haptic('confirm');
      select(null);
    } catch (e) {
      if (isSuperseded(e)) {
        setDel(null);
        return;
      }
      if (
        e instanceof BackendError &&
        e.code !== 'maintenance' &&
        (e.offline || e.status === 0 || e.status >= 500)
      )
        setDel({ id: item.id, step: 'unsure' });
      else {
        haptic('reject');
        setDel({ id: item.id, step: 'problem', text: errorText(e) });
      }
    } finally {
      deleting.current = false;
    }
  };

  const m = useMemo(() => {
    const active = data.recurring.filter((r) => r.status === 'active');
    const sortByDue = (a: RecurringItem, b: RecurringItem) =>
      (a.nextDueDate ?? '').localeCompare(b.nextDueDate ?? '');
    const monthlyOut = display.dual((cur) =>
      Math.round(
        active
          .filter((r) => r.expectedAmount < 0)
          .reduce(
            (s, r) =>
              s +
              (convertAmount(-r.expectedAmount, r.currency, cur, data.fxRates) ?? 0) *
                PER_MONTH[r.frequency],
            0,
          ),
      ),
    );
    // Every charge left this month, so weekly items count each time they fall due.
    const upcoming = upcomingCharges(active, today, daysLeftInMonth(today)).filter(
      (u) => u.item.kind !== 'income',
    );
    // What this month's bills and subscriptions have taken so far, by the reports' rules.
    const outgoing = new Set(data.recurring.filter((r) => r.kind !== 'income').map((r) => r.id));
    const charged = data.transactions.filter((t) => t.recurringId && outgoing.has(t.recurringId));
    const paid = summarizeSpending(charged, lookups.treatment, {
      from: firstDayOfMonth(monthOf(today)),
      to: today,
      currency: display.reportCurrency,
      rates: data.fxRates,
    }).spending;
    const dueTotal = display.dual((cur) =>
      upcoming.reduce(
        (s, u) =>
          s - (convertAmount(u.item.expectedAmount, u.item.currency, cur, data.fxRates) ?? 0),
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
    const toReview = active.filter((r) => r.kind === 'subscription' && r.decision === 'review');
    return {
      bills: active.filter((r) => r.kind === 'bill').sort(sortByDue),
      subscriptions: active.filter((r) => r.kind === 'subscription').sort(sortByDue),
      income: active.filter((r) => r.kind === 'income').sort(sortByDue),
      paused: data.recurring.filter((r) => r.status === 'paused').sort(sortByDue),
      archived: data.recurring.filter((r) => r.status === 'cancelled'),
      groups: groupByDue(active, today),
      monthlyOut,
      dueTotal,
      paid,
      noRateText: skippedItemsText(noRate, display.reportCurrency),
      increases,
      toReview,
    };
  }, [data.recurring, data.transactions, data.fxRates, lookups, display, today]);

  const iconOf = (r: RecurringItem) => {
    const cat = r.categoryId ? lookups.categoriesById.get(r.categoryId) : undefined;
    return { icon: cat?.icon ?? ('repeat' as const), color: cat?.color ?? ('c1' as const) };
  };
  // "Keep" is the quiet answer; only the ones that need something get a badge.
  const badge = (r: RecurringItem) =>
    r.decision && r.decision !== 'keep' ? (
      <Badge label={DECISION[r.decision].label} tone={DECISION[r.decision].tone} align="end" />
    ) : null;

  const row = (r: RecurringItem) => (
    <ListRow
      key={r.id}
      title={r.name}
      subtitle={`${whenLabel(r.nextDueDate, today)} · ${r.frequency}${r.isVariable ? ' · varies' : ''}`}
      leading={<IconBadge {...iconOf(r)} />}
      onPress={() => select(r.id)}
      trailing={
        <VStack align="flex-end" gap="xxs">
          <Amount amount={r.expectedAmount} currency={r.currency} colorize="flow" />
          {badge(r)}
        </VStack>
      }
      testID={`recurring-${r.id}`}
    />
  );

  const cell = (r: RecurringItem) => (
    <PressableScale
      key={r.id}
      onPress={() => select(r.id)}
      accessibilityLabel={`${r.name}, ${whenLabel(r.nextDueDate, today)}`}
      containerStyle={styles.cell}
      style={styles.tile}
      testID={`recurring-${r.id}`}
    >
      <HStack justify="space-between" align="center">
        <IconBadge {...iconOf(r)} size="sm" />
        {badge(r)}
      </HStack>
      <Text variant="bodyStrong" numberOfLines={1}>
        {r.name}
      </Text>
      <Amount amount={r.expectedAmount} currency={r.currency} colorize="flow" align="left" />
      <Text variant="caption" tone="muted" numberOfLines={1}>
        {`${whenLabel(r.nextDueDate, today)}${r.isVariable ? ' · varies' : ''}`}
      </Text>
    </PressableScale>
  );

  const items = (list: RecurringItem[]) =>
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

  const selectedInc = selected ? priceIncrease(selected) : null;
  const money = (v: number, c = display.reportCurrency) => formatMoney(v, c, { cents: 'never' });
  const otherView = view === 'list' ? 'grid' : 'list';
  const empty = m.groups.length === 0;

  const worthALook =
    m.increases.length + m.toReview.length > 0 ? (
      <Section title="Worth a look" testID="recurring-worth-a-look">
        {m.increases.map(({ r, inc }) => (
          <PressableRow
            key={r.id}
            onPress={() => select(r.id)}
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
                {`${money(Math.abs(monthlyEquivalent(r)) * 12, r.currency)} a year`}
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
          trailing={
            g.id === 'this_month' ? (
              <DualAmount
                {...pickDual(display, m.dueTotal, (v) => v)}
                size="small"
                tone="muted"
                format={{ cents: 'never' }}
                testID="recurring-due-total"
              />
            ) : undefined
          }
          testID={`recurring-group-${g.id}`}
        >
          {g.kinds.map((k) => (
            <View key={k.kind} testID={`recurring-group-${g.id}-${k.kind}`}>
              <Text variant="caption" tone="muted" style={styles.kind}>
                {k.title}
              </Text>
              {items(k.items)}
            </View>
          ))}
        </Section>
      ))}
      {m.paused.length > 0 ? (
        <Section title="Paused">
          {m.paused.map((r) => (
            <ListRow
              key={r.id}
              title={r.name}
              subtitle={`Paused · ${r.frequency}`}
              leading={<IconBadge icon="clock" color="c3" />}
              dimmed
              onPress={() => select(r.id)}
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
              onPress={() => select(r.id)}
              trailing={<Amount amount={r.expectedAmount} currency={r.currency} />}
              testID={`recurring-${r.id}`}
            />
          ))}
        </Section>
      ) : null}
    </>
  );
  const calendar = empty ? null : <DueCalendar weeks={wide ? 5 : 2} onOpen={select} />;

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
                {`in a usual month, ${m.bills.length} bills and ${m.subscriptions.length} subscriptions`}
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
              {calendar}
              {worthALook}
            </>
          }
          sideFirst
        />
      )}

      <BottomSheet
        visible={selected !== null}
        onClose={() => select(null)}
        title={selected?.name ?? ''}
        testID="recurring-sheet"
      >
        {selected ? (
          <VStack gap="md">
            <HStack justify="space-between">
              <VStack gap="xxs">
                <Text variant="label" tone="muted">
                  {selected.isVariable ? 'About' : 'Next charge'}
                </Text>
                <Amount
                  amount={selected.expectedAmount}
                  currency={selected.currency}
                  align="left"
                />
              </VStack>
              <VStack gap="xxs" align="flex-end">
                <Text variant="label" tone="muted">
                  Per month
                </Text>
                <Amount amount={monthlyEquivalent(selected)} currency={selected.currency} />
              </VStack>
            </HStack>
            <Text variant="caption" tone="muted">
              {`${FREQUENCY_LABEL[selected.frequency]}, next ${whenLabel(selected.nextDueDate, today)}${selected.detectedBy === 'user' ? '. Added by you.' : ''}`}
            </Text>
            {selectedInc ? (
              <Banner tone="pending" icon="trending-up">
                <Text variant="caption">
                  {`Up ${Math.round(selectedInc.pct * 100)}% since ${formatShortDate(selectedInc.since, today)}`}
                </Text>
              </Banner>
            ) : null}
            {selected.kind === 'subscription' ? (
              <VStack gap="xs">
                <Text variant="label" tone="muted">
                  Your decision
                </Text>
                <SegmentedControl
                  accessibilityLabel="Decision"
                  value={selected.decision ?? 'review'}
                  onChange={(d) => {
                    setDecision(selected.id, d);
                    haptic('selection');
                  }}
                  options={[
                    { value: 'keep', label: 'Keep' },
                    { value: 'review', label: 'Review' },
                    { value: 'cancel', label: 'Cancel' },
                  ]}
                />
              </VStack>
            ) : null}
            {selected.status === 'cancelled' ? (
              <Button
                label="Mark as active again"
                variant="secondary"
                onPress={() => setRecurringStatus(selected.id, 'active')}
                testID="recurring-reactivate"
              />
            ) : (
              <VStack gap="xs">
                <Text variant="caption" tone="muted">
                  {selected.status === 'paused'
                    ? 'Paused: it stays here but is left out of totals and what is due. Resume it when it starts again.'
                    : 'Pause it for a while, or archive it when it has stopped. Neither deletes it.'}
                </Text>
                <HStack gap="sm" wrap>
                  {selected.status === 'paused' ? (
                    <Button
                      label="Resume"
                      icon="refresh-cw"
                      variant="secondary"
                      onPress={() => {
                        setRecurringStatus(selected.id, 'active');
                        haptic('confirm');
                      }}
                      testID="recurring-resume"
                    />
                  ) : (
                    <Button
                      label="Pause"
                      icon="clock"
                      variant="secondary"
                      onPress={() => {
                        setRecurringStatus(selected.id, 'paused');
                        haptic('confirm');
                      }}
                      testID="recurring-pause"
                    />
                  )}
                  {selected.kind === 'subscription' ? (
                    <Button
                      label="I cancelled it"
                      variant="danger"
                      onPress={() => {
                        setRecurringStatus(selected.id, 'cancelled');
                        haptic('confirm');
                        select(null);
                      }}
                      testID="recurring-mark-cancelled"
                    />
                  ) : (
                    <Button
                      label="Archive"
                      variant="danger"
                      onPress={() => {
                        setRecurringStatus(selected.id, 'cancelled');
                        haptic('confirm');
                        select(null);
                      }}
                      testID="recurring-archive"
                    />
                  )}
                </HStack>
              </VStack>
            )}
            {selected.detectedBy === 'user' ? (
              <VStack gap="xs">
                <Button
                  label={
                    del?.id === selected.id && del.step === 'confirm'
                      ? `Delete "${selected.name}" for good`
                      : del?.id === selected.id && del.step === 'unsure'
                        ? 'Try deleting again'
                        : 'Delete'
                  }
                  variant="danger"
                  loading={del?.id === selected.id && del.step === 'sending'}
                  onPress={() => void remove(selected)}
                  testID="recurring-delete"
                />
                {del?.id === selected.id && del.step === 'confirm' ? (
                  <Text variant="caption" tone="muted" testID="recurring-delete-confirm">
                    Tap again to delete it. Its transactions stay; they stop pointing to it.
                  </Text>
                ) : null}
                {del?.id === selected.id && del.step === 'unsure' ? (
                  <Text variant="caption" tone="pending" testID="recurring-delete-unsure">
                    {`Your backend didn't answer, so the app doesn't know whether it was deleted. Deleting again changes nothing twice.`}
                  </Text>
                ) : null}
                {del?.id === selected.id && del.step === 'problem' ? (
                  <Text variant="caption" tone="danger" testID="recurring-delete-problem">
                    {`Not deleted. ${del.text}`}
                  </Text>
                ) : null}
              </VStack>
            ) : null}
          </VStack>
        ) : null}
      </BottomSheet>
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
