import { useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import {
  PER_MONTH,
  convertAmount,
  daysBetween,
  formatShortDate,
  monthlyEquivalent,
  priceIncrease,
  upcomingCharges,
  type RecurringItem,
  type SubscriptionDecision,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Badge, Chip, SegmentedControl, type BadgeTone } from '../../design/components/Controls';
import { Banner, EmptyState, IconBadge, SectionHeader } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { PressableScale } from '../../design/components/PressableScale';
import { Screen } from '../../design/components/Screen';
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
  return formatShortDate(date, today);
}

/**
 * Recurring bills, subscriptions and income (session C): upcoming charges,
 * keep / cancel / review decisions and price-increase alerts.
 */
export function RecurringScreen() {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const display = useMoneyDisplay();
  const view = useSettings().recurringView ?? 'list';
  const columns = gridColumns(useWindowDimensions().width);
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
      noRateText: skippedItemsText(noRate, display.reportCurrency),
      increases,
      toReview,
    };
  }, [data.recurring, data.fxRates, display, today]);

  const row = (r: RecurringItem) => {
    const cat = r.categoryId ? lookups.categoriesById.get(r.categoryId) : undefined;
    return (
      <ListRow
        key={r.id}
        title={r.name}
        subtitle={`${whenLabel(r.nextDueDate, today)} · ${r.frequency}${r.isVariable ? ' · varies' : ''}`}
        leading={<IconBadge icon={cat?.icon ?? 'repeat'} color={cat?.color ?? 'c1'} />}
        onPress={() => select(r.id)}
        showChevron
        trailing={
          <VStack align="flex-end" gap="xxs">
            <Amount amount={r.expectedAmount} currency={r.currency} colorize="flow" />
            {r.decision ? (
              <Badge label={DECISION[r.decision].label} tone={DECISION[r.decision].tone} />
            ) : null}
          </VStack>
        }
        testID={`recurring-${r.id}`}
      />
    );
  };

  const cell = (r: RecurringItem) => {
    const cat = r.categoryId ? lookups.categoriesById.get(r.categoryId) : undefined;
    return (
      <PressableScale
        key={r.id}
        onPress={() => select(r.id)}
        accessibilityLabel={`${r.name}, ${whenLabel(r.nextDueDate, today)}`}
        containerStyle={styles.cell}
        style={styles.fill}
        testID={`recurring-${r.id}`}
      >
        <Card style={styles.fill}>
          <VStack gap="xs">
            <HStack justify="space-between" align="center">
              <IconBadge icon={cat?.icon ?? 'repeat'} color={cat?.color ?? 'c1'} size="sm" />
              {r.decision ? (
                <Badge label={DECISION[r.decision].label} tone={DECISION[r.decision].tone} />
              ) : null}
            </HStack>
            <Text variant="bodyStrong" numberOfLines={1}>
              {r.name}
            </Text>
            <Amount amount={r.expectedAmount} currency={r.currency} colorize="flow" align="left" />
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {`${whenLabel(r.nextDueDate, today)}${r.isVariable ? ' · varies' : ''}`}
            </Text>
          </VStack>
        </Card>
      </PressableScale>
    );
  };

  const items = (list: RecurringItem[]) =>
    view === 'grid' ? (
      <VStack gap="sm" testID="recurring-grid">
        {chunk(list, columns).map((rowItems, i) => (
          <View key={i} style={styles.gridRow}>
            {rowItems.map(cell)}
            {Array.from({ length: columns - rowItems.length }, (_, j) => (
              <View key={`pad-${j}`} style={styles.cell} />
            ))}
          </View>
        ))}
      </VStack>
    ) : (
      <Card padding="none">{list.map(row)}</Card>
    );

  const selectedInc = selected ? priceIncrease(selected) : null;

  return (
    <Screen title="Recurring" actions={<CurrencyChip />} testID="screen-recurring">
      <Card>
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            Bills and subscriptions per month
          </Text>
          <DualAmount
            {...pickDual(display, m.monthlyOut, (v) => v)}
            size="large"
            align="left"
            format={{ cents: 'never' }}
            testID="recurring-monthly"
          />
          <Text variant="caption" tone="muted">
            {`${m.bills.length} bills · ${m.subscriptions.length} subscriptions${m.paused.length > 0 ? ` · ${m.paused.length} paused` : ''}`}
          </Text>
          {m.noRateText ? (
            <Text variant="caption" tone="muted" testID="recurring-no-rate">
              {m.noRateText}
            </Text>
          ) : null}
        </VStack>
      </Card>
      <HStack justify="space-between" gap="sm" wrap>
        <Button
          label="Add a bill or subscription"
          icon="plus"
          size="sm"
          variant="secondary"
          onPress={() => setAdding(true)}
          testID="recurring-add"
        />
        <HStack gap="xs">
          <Chip
            label="List"
            icon="list"
            selected={view === 'list'}
            accessibilityLabel="Show as a list"
            onPress={() => updateSettings({ recurringView: 'list' })}
            testID="recurring-view-list"
          />
          <Chip
            label="Grid"
            icon="layout-dashboard"
            selected={view === 'grid'}
            accessibilityLabel="Show as a grid"
            onPress={() => updateSettings({ recurringView: 'grid' })}
            testID="recurring-view-grid"
          />
        </HStack>
      </HStack>
      <AddRecurringSheet visible={adding} onClose={() => setAdding(false)} />

      {m.increases.map(({ r, inc }) => (
        <Banner key={r.id} tone="pending" icon="trending-up">
          <Text
            variant="bodyStrong"
            testID={`increase-${r.id}`}
          >{`${r.name} went up ${Math.round(inc.pct * 100)}%`}</Text>
          <HStack gap="xs" wrap>
            <MoneyText amount={inc.from} currency={r.currency} size="small" tone="muted" />
            <Text variant="caption" tone="muted">
              to
            </Text>
            <MoneyText amount={inc.to} currency={r.currency} size="small" />
            <Text variant="caption" tone="muted">
              since {formatShortDate(inc.since, today)}, about
            </Text>
            <MoneyText amount={inc.yearlyImpact} currency={r.currency} size="small" />
            <Text variant="caption" tone="muted">
              more a year
            </Text>
          </HStack>
        </Banner>
      ))}

      {m.toReview.length > 0 ? (
        <Banner tone="accent" icon="info">
          <Text variant="bodyStrong">{`${m.toReview.length} subscription${m.toReview.length === 1 ? '' : 's'} to review`}</Text>
          <Text variant="caption" tone="muted">
            {m.toReview.map((r) => r.name).join(', ')}
          </Text>
        </Banner>
      ) : null}

      {m.groups.length === 0 ? (
        <Card>
          <EmptyState
            icon="repeat"
            title="No bills or subscriptions yet"
            message="Your Worker finds them in your transactions every night. Settings, AI, Run AI jobs now looks right away. You can also add one by hand above."
            testID="recurring-empty"
          />
        </Card>
      ) : null}
      {m.groups.map((g) => (
        <VStack key={g.id} gap="sm" testID={`recurring-group-${g.id}`}>
          <SectionHeader
            title={g.title}
            trailing={
              g.id === 'this_month' ? (
                <DualAmount
                  {...pickDual(display, m.dueTotal, (v) => v)}
                  size="small"
                  format={{ cents: 'never' }}
                  testID="recurring-due-total"
                />
              ) : undefined
            }
          />
          {g.kinds.map((k) => (
            <VStack key={k.kind} gap="xs" testID={`recurring-group-${g.id}-${k.kind}`}>
              <Text variant="caption" tone="muted">
                {k.title}
              </Text>
              {items(k.items)}
            </VStack>
          ))}
        </VStack>
      ))}
      {m.paused.length > 0 ? (
        <View>
          <SectionHeader title="Paused" />
          <Card padding="none">
            {m.paused.map((r) => (
              <ListRow
                key={r.id}
                title={r.name}
                subtitle={`Paused · ${r.frequency}`}
                leading={<IconBadge icon="clock" color="c3" />}
                dimmed
                onPress={() => select(r.id)}
                showChevron
                trailing={<Amount amount={r.expectedAmount} currency={r.currency} />}
                testID={`recurring-${r.id}`}
              />
            ))}
          </Card>
        </View>
      ) : null}
      {m.archived.length > 0 ? (
        <View style={styles.last}>
          <SectionHeader
            title={`Archived (${m.archived.length})`}
            trailing={
              <Button
                label={showArchived ? 'Hide' : 'Show'}
                size="sm"
                variant="ghost"
                icon={showArchived ? 'chevron-up' : 'chevron-down'}
                accessibilityLabel={showArchived ? 'Hide archived' : 'Show archived'}
                onPress={() => setShowArchived((v) => !v)}
                testID="recurring-archived-toggle"
              />
            }
          />
          {showArchived ? (
            <Card padding="none">
              {m.archived.map((r) => (
                <ListRow
                  key={r.id}
                  title={r.name}
                  subtitle={r.kind === 'subscription' ? 'Cancelled' : 'Archived'}
                  dimmed
                  onPress={() => select(r.id)}
                  trailing={<Amount amount={r.expectedAmount} currency={r.currency} />}
                  testID={`recurring-${r.id}`}
                />
              ))}
            </Card>
          ) : null}
        </View>
      ) : (
        <View style={styles.last} />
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
                    {`Your Worker didn't answer, so the app doesn't know whether it was deleted. Deleting again changes nothing twice.`}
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
  last: { paddingBottom: theme.space.lg },
  gridRow: { flexDirection: 'row', gap: theme.space.sm },
  cell: { flex: 1, minWidth: 0 },
  fill: { flex: 1 },
}));
