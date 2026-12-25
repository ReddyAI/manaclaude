import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import {
  daysBetween,
  formatComingDate,
  formatMoney,
  formatMonthShort,
  formatShortDate,
  monthlyEquivalent,
  monthOf,
  PER_YEAR,
  priceIncrease,
  type MinorUnits,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { BarChart } from '../../design/components/charts/Charts';
import { Columns } from '../../design/components/Columns';
import { SegmentedControl } from '../../design/components/Controls';
import { Banner, EmptyState, IconBadge } from '../../design/components/Decor';
import { FormGroup } from '../../design/components/Form';
import { Hero } from '../../design/components/Hero';
import { HStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { useBills } from '../../data/bills';
import { useLookups, useToday } from '../../data/selectors';
import { useFinanceSelector } from '../../data/store';
import { goBack, goTo } from '../../navigation/navigate';
import { Amount } from '../currency/Amount';
import { CurrencyChip } from '../currency/CurrencyChip';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { BillSharing } from '../sharing/BillSharing';
import { useBillParts } from '../sharing/useBillParts';
import { DetailRow } from '../transactions/DetailRow';
import { TransactionDetailSheet } from '../transactions/TransactionDetailSheet';
import {
  dropRecurringFromData,
  editRecurring,
  forgetName,
  setDecision,
  setRecurringStatus,
} from './actions';
import { BillingSection } from './BillingSection';
import { isLate, newestByAccount, nextAfter, stopped } from './billFacts';
import { DeleteBillSheet } from './DeleteBillSheet';
import { EditBillSheet } from './EditBillSheet';
import { FREQUENCY_LABEL } from './recurringEdit';

/** Charges shown before "Show all". */
const ROWS = 6;
const BARS = 12;

/**
 * /recurring/<id>: one bill, subscription or pay. What is next, every charge
 * it has had, whether to keep it, how to cancel it and what it goes by.
 */
export function BillScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { items, charges } = useBills();
  const item = items.find((r) => r.id === id);
  // While the page slides away after a delete it still shows what it was.
  const [last, setLast] = useState<RecurringItem | null>(null);
  const [leaving, setLeaving] = useState(false);
  if (item && item !== last) setLast(item);
  const shown = item ?? (leaving && last?.id === id ? last : undefined);
  if (!shown)
    return (
      <Screen title="Bill" back="/recurring" testID="screen-bill">
        <Card>
          <EmptyState
            icon="repeat"
            title="This bill is gone"
            message="It may have been deleted on another device."
            actionLabel="Back to Recurring"
            onAction={() => goBack('/recurring')}
            testID="bill-missing"
          />
        </Card>
      </Screen>
    );
  return (
    <BillPage
      key={shown.id}
      item={shown}
      charges={charges.get(shown.id) ?? NONE}
      onDeleted={() => {
        setLeaving(true);
        dropRecurringFromData(shown.id);
        goBack('/recurring');
      }}
    />
  );
}

const NONE: readonly Transaction[] = [];

function BillPage({
  item,
  charges,
  onDeleted,
}: {
  item: RecurringItem;
  /** Newest first. */
  charges: readonly Transaction[];
  onDeleted: () => void;
}) {
  const lookups = useLookups();
  const today = useToday();
  const { present } = useMoneyDisplay();
  const mine = useBillParts().get(item.id);
  const newest = useFinanceSelector((d) => newestByAccount(d.transactions));
  const [open, setOpen] = useState<Transaction | null>(null);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const editOpened = useOpened(editing);
  const [deleting, setDeleting] = useState(false);
  const deleteOpened = useOpened(deleting);

  const out = item.expectedAmount < 0;
  const say = (amount: MinorUnits) => {
    const { main } = present(Math.abs(amount), item.currency);
    return formatMoney(main.amount, main.currency);
  };
  const category = item.categoryId ? lookups.categoriesById.get(item.categoryId) : undefined;
  const account = item.accountId ? lookups.accountsById.get(item.accountId) : undefined;
  const increase = priceIncrease(item);
  const quiet = stopped([item], newest, today).length > 0;
  const next = quiet ? nextAfter(item, today) : null;
  const yearly = (amount: MinorUnits) => Math.abs(amount * PER_YEAR[item.frequency]);
  const isPlan = item.kind === 'subscription';

  const when = (() => {
    if (item.status === 'cancelled') return isPlan ? 'Cancelled' : 'Archived';
    if (item.status === 'paused') return 'Paused';
    if (!item.nextDueDate) return 'Not scheduled';
    if (isLate(item, today))
      return `Was due ${formatShortDate(item.nextDueDate, today)}, not ${out ? 'charged' : 'arrived'} yet`;
    const days = daysBetween(today, item.nextDueDate);
    const what = out ? 'Next charge' : 'Next payday';
    if (days === 0) return `${what} is today`;
    if (days === 1) return `${what} is tomorrow`;
    return `${what} ${formatComingDate(item.nextDueDate, today)}`;
  })();
  const caption = [
    FREQUENCY_LABEL[item.frequency],
    item.isVariable ? 'the amount changes' : null,
    item.detectedBy === 'user' ? 'added by you' : null,
  ]
    .filter(Boolean)
    .join(', ');

  const bars = charges.slice(0, BARS).reverse();
  const short = item.frequency === 'weekly' || item.frequency === 'biweekly';
  const lastYear = charges.slice(0, PER_YEAR[item.frequency]).map((t) => Math.abs(t.amount));
  const total = charges.reduce((s, t) => s + Math.abs(t.amount), 0);
  const first = charges.at(-1);
  const oneAccount = charges.every((t) => t.accountId === charges[0]?.accountId);

  const setStatus = (status: RecurringItem['status']) => {
    haptic('confirm');
    setRecurringStatus(item.id, status);
  };
  const gone = (
    <Button
      label={isPlan ? 'I cancelled it' : 'Archive'}
      variant="secondary"
      size="sm"
      onPress={() => setStatus('cancelled')}
      testID={isPlan ? 'recurring-mark-cancelled' : 'recurring-archive'}
    />
  );

  return (
    <Screen
      title={item.name}
      back="/recurring"
      actions={
        <>
          <CurrencyChip />
          <IconButton
            icon="pencil"
            accessibilityLabel={`Change ${item.name}`}
            onPress={() => setEditing(true)}
            testID="bill-edit"
          />
        </>
      }
      testID="screen-bill"
    >
      <Hero
        label={when}
        caption={
          <>
            {mine === undefined ? null : (
              <Text variant="bodyStrong" numeric testID="bill-mine">
                {`Your part is ${say(mine)}`}
              </Text>
            )}
            <Text variant="label" tone="muted">
              {caption}
            </Text>
          </>
        }
        footer={
          bars.length > 1 ? (
            <BarChart
              data={bars.map((t) => ({
                label: short
                  ? String(Number(t.date.slice(8, 10)))
                  : formatMonthShort(monthOf(t.date)),
                value: Math.abs(t.amount),
              }))}
              role={out ? 'accent' : 'income'}
              highlightIndex={bars.length - 1}
              onSelect={(i) => setOpen(bars[i]!)}
              accessibilityLabel={`What ${item.name} came to each time`}
              testID="bill-bars"
            />
          ) : undefined
        }
        testID="bill-hero"
      >
        <Amount
          amount={Math.abs(item.expectedAmount)}
          currency={item.currency}
          size="hero"
          align="left"
          testID="bill-amount"
        />
      </Hero>

      {quiet && next ? (
        <Banner
          tone="pending"
          icon="triangle-alert"
          action="Still running"
          onAction={() => {
            haptic('confirm');
            editRecurring(item.id, { nextDueDate: next });
          }}
          actionTestID="bill-still-running"
        >
          <Text variant="caption" testID="bill-quiet">
            {`Nothing since ${formatShortDate(item.lastDate!, today)}. Did you cancel it?`}
          </Text>
        </Banner>
      ) : null}
      {increase ? (
        <Banner tone="pending" icon="trending-up">
          <Text variant="caption" numeric testID="bill-increase">
            {`Up ${Math.round(increase.pct * 100)}% on ${formatShortDate(increase.since, today)}, from ${say(increase.from)} to ${say(increase.to)}. That is ${say(increase.yearlyImpact)} more a year.`}
          </Text>
        </Banner>
      ) : null}
      {isPlan && item.status !== 'cancelled' ? (
        <FormGroup label="Keep it?">
          <SegmentedControl
            accessibilityLabel="Decision"
            value={item.decision ?? 'review'}
            onChange={(d) => {
              setDecision(item.id, d);
              haptic('selection');
            }}
            options={[
              { value: 'keep', label: 'Keep' },
              { value: 'review', label: 'Review' },
              { value: 'cancel', label: 'Cancel' },
            ]}
          />
        </FormGroup>
      ) : null}

      <Columns
        main={
          <Section
            title={out ? 'Charges' : 'Payments'}
            note={String(charges.length)}
            action={charges.length > ROWS ? (all ? 'Show fewer' : 'Show all') : undefined}
            onAction={() => setAll((v) => !v)}
            actionTestID="bill-all-charges"
            testID="bill-charges"
          >
            {charges.length === 0 ? (
              <EmptyState
                icon="receipt"
                title="None yet"
                message={`Open a transaction and pick ${item.name} as its bill to put it here.`}
                testID="bill-no-charges"
              />
            ) : (
              (all ? charges : charges.slice(0, ROWS)).map((t) => (
                <ListRow
                  key={t.id}
                  title={formatShortDate(t.date, today)}
                  subtitle={
                    [
                      t.pending ? 'Pending' : null,
                      oneAccount ? null : lookups.accountsById.get(t.accountId)?.name,
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                  trailing={
                    <Amount amount={t.amount} currency={t.currency} date={t.date} colorize="flow" />
                  }
                  onPress={() => setOpen(t)}
                  showChevron
                  dense
                  testID={`bill-charge-${t.id}`}
                />
              ))
            )}
          </Section>
        }
        side={
          <>
            <Section title={isPlan ? 'What it costs' : 'In numbers'} testID="bill-numbers">
              {item.frequency === 'monthly' ? null : (
                <DetailRow
                  label="In a month"
                  value={say(mine === undefined ? monthlyEquivalent(item) : monthlyOf(item, mine))}
                />
              )}
              <DetailRow
                label={mine === undefined ? 'In a year' : 'Your part in a year'}
                value={say(yearly(mine ?? item.expectedAmount))}
                testID="bill-yearly"
              />
              {item.isVariable && lastYear.length > 2 ? (
                <DetailRow
                  label="Between"
                  value={`${say(Math.min(...lastYear))} and ${say(Math.max(...lastYear))}`}
                />
              ) : null}
              {first ? (
                <DetailRow
                  label={out ? 'Paid so far' : 'Received so far'}
                  value={`${say(total)} since ${formatShortDate(first.date, today)}`}
                  testID="bill-total"
                />
              ) : null}
              <DetailRow
                label="Category"
                value={category?.name ?? null}
                empty="Pick a category"
                leading={
                  category ? (
                    <IconBadge icon={category.icon} color={category.color} size="sm" />
                  ) : undefined
                }
                onPress={() => setEditing(true)}
              />
              <DetailRow
                label={out ? 'Paid from' : 'Paid into'}
                value={account?.name ?? null}
                empty="Pick an account"
                onPress={account ? () => goTo(`/accounts/${account.id}`) : () => setEditing(true)}
                action={account ? 'Open' : 'Change'}
                testID="bill-account"
              />
            </Section>
            {out && item.kind !== 'transfer' ? (
              <Section testID="bill-shared">
                <BillSharing item={item} mine={mine} />
              </Section>
            ) : null}
            {out && item.kind !== 'transfer' ? (
              <BillingSection item={item} latest={charges[0]} />
            ) : null}
            {item.matches?.length ? (
              <Section
                title="Names that count"
                caption="Charges with these names come here by themselves, on any account."
                testID="bill-names"
              >
                {item.matches.map((m) => (
                  <ListRow
                    key={`${m.name}|${m.about ?? ''}`}
                    title={m.name}
                    subtitle={
                      m.about === undefined
                        ? 'Any amount'
                        : `About ${formatMoney(Math.abs(m.about), item.currency)}`
                    }
                    trailing={
                      <IconButton
                        icon="x"
                        size="sm"
                        accessibilityLabel={`Stop counting ${m.name}`}
                        onPress={() => {
                          haptic('confirm');
                          forgetName(item.id, m);
                        }}
                        testID={`bill-forget-${m.name}`}
                      />
                    }
                  />
                ))}
              </Section>
            ) : null}
            <HStack gap="sm" wrap>
              {item.status === 'active' ? (
                <Button
                  label="Pause"
                  icon="clock"
                  variant="secondary"
                  size="sm"
                  onPress={() => setStatus('paused')}
                  testID="recurring-pause"
                />
              ) : (
                <Button
                  label={item.status === 'paused' ? 'Resume' : 'Mark as active again'}
                  icon="refresh-cw"
                  variant="secondary"
                  size="sm"
                  onPress={() => setStatus('active')}
                  testID={item.status === 'paused' ? 'recurring-resume' : 'recurring-reactivate'}
                />
              )}
              {item.status === 'cancelled' ? null : gone}
              {item.detectedBy === 'user' ? (
                <Button
                  label="Delete"
                  variant="danger"
                  size="sm"
                  onPress={() => setDeleting(true)}
                  testID="recurring-delete-start"
                />
              ) : null}
            </HStack>
            <Text variant="caption" tone="muted">
              {item.status === 'cancelled'
                ? 'It no longer counts anywhere. Its past charges stay.'
                : item.status === 'paused'
                  ? 'Left out of totals and of what is due until you resume it.'
                  : `Paused, it is left out of totals for a while. ${isPlan ? 'Say so once you cancelled it' : 'Archive it once it has stopped'}, and it leaves the list.`}
            </Text>
          </>
        }
      />

      <TransactionDetailSheet
        txn={open}
        lookups={lookups}
        onClose={() => setOpen(null)}
        openedFrom={`/recurring/${item.id}`}
      />
      {editOpened ? (
        <EditBillSheet item={item} visible={editing} onClose={() => setEditing(false)} />
      ) : null}
      {deleteOpened ? (
        <DeleteBillSheet
          item={item}
          visible={deleting}
          onClose={() => setDeleting(false)}
          onDeleted={onDeleted}
        />
      ) : null}
    </Screen>
  );
}

const monthlyOf = (item: RecurringItem, amount: MinorUnits) =>
  monthlyEquivalent({ ...item, expectedAmount: amount });
