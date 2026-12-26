import { useState } from 'react';
import {
  formatMoney,
  formatShortDate,
  personOn,
  whyNoAnswer,
  type MoneyBack,
  type Transaction,
} from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { Banner, IconBadge } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import type { Lookups } from '../../data/selectors';
import { answerCredit, cancelExpected, releaseCredit } from './actions';
import { activeLink, costOf, moneyBackPurchase } from './display';
import { ExpectMoneyBackSheet } from './ExpectMoneyBackSheet';
import { MoneyBackSheet } from './MoneyBackSheet';

const KIND: Record<MoneyBack['kind'], string> = {
  offer: 'Card offer',
  refund: 'Refund',
  cash_back: 'Cash back',
};

/**
 * On the page of a purchase: what came back for it, what still should and what
 * the card pays. On the page of money that came in: the purchase it is for, or
 * the question which one that is.
 */
export function MoneyBackSection({
  txn,
  lookups,
  onOpen,
}: {
  txn: Transaction;
  lookups: Lookups;
  /** Opens another transaction in the same sheet. */
  onOpen: (id: string) => void;
}) {
  if (txn.splitParentId) return null;
  return txn.amount < 0 ? (
    <CameBack txn={txn} lookups={lookups} onOpen={onOpen} />
  ) : (
    <CameFor txn={txn} lookups={lookups} onOpen={onOpen} />
  );
}

type Props = Parameters<typeof MoneyBackSection>[0];

/** Of a purchase. */
function CameBack({ txn, lookups, onOpen }: Props) {
  const { moneyBack, accountsById } = lookups;
  const rows = moneyBack.byPurchase.get(txn.id) ?? [];
  const cost = costOf(txn, lookups);
  if (rows.length === 0 && cost.cashBack === 0) return null;
  const money = (n: number) => formatMoney(n, txn.currency);
  return (
    <VStack gap="sm" testID="money-back">
      <Text variant="label" tone="muted">
        Came back
      </Text>
      <SheetRows>
        {rows.map((m) => {
          const credit = m.creditId ? lookups.transactionsById.get(m.creditId) : undefined;
          return credit ? (
            <ListRow
              key={m.id}
              title={KIND[m.kind]}
              subtitle={[
                credit.name,
                formatShortDate(credit.date),
                ...(credit.excluded ? ['Left out of reports'] : []),
              ].join(' · ')}
              leading={<IconBadge icon="undo-2" color="c2" size="sm" />}
              trailing={
                <MoneyText amount={credit.amount} currency={credit.currency} colorize="signed" />
              }
              showChevron
              dense
              onPress={() => onOpen(credit.id)}
              testID={`money-back-${credit.id}`}
            />
          ) : (
            <ListRow
              key={m.id}
              title={`${money(m.amount)} expected`}
              subtitle="Counts once it's there. After 30 days without it you get an alert."
              subtitleLines={2}
              leading={<IconBadge icon="undo-2" color="c12" size="sm" />}
              trailing={
                <Button
                  label="Not coming"
                  variant="secondary"
                  size="sm"
                  accessibilityLabel={`${money(m.amount)} isn't coming back after all`}
                  onPress={() => {
                    haptic('tap');
                    cancelExpected(m.id);
                  }}
                  testID={`cancel-expected-${m.id}`}
                />
              }
              dense
              testID={`expected-${m.id}`}
            />
          );
        })}
        {cost.cashBack > 0 ? (
          <ListRow
            title={`About ${money(cost.cashBack)} cash back`}
            subtitle={`From the rates on ${accountsById.get(txn.accountId)?.name ?? 'the card'}'s page`}
            leading={<IconBadge icon="hand-coins" color="c2" size="sm" />}
            dense
            testID="cash-back-estimate"
          />
        ) : null}
      </SheetRows>
    </VStack>
  );
}

/** Of money that came in. */
function CameFor({ txn, lookups, onOpen }: Props) {
  const [picking, setPicking] = useState(false);
  const opened = useOpened(picking);
  const { byCredit, suggestions, forNone } = lookups.moneyBack;
  const settled = byCredit.get(txn.id);
  const purchase = moneyBackPurchase(txn, lookups);
  const likely = (suggestions.get(txn.id) ?? []).flatMap(
    (m) => (m.purchaseId && lookups.transactionsById.get(m.purchaseId)) || [],
  );
  const asks = !settled && likely.length > 0;
  if (!settled && !asks && !forNone.has(txn.id)) return null;
  const another = (
    <Button
      label={purchase ? 'Another purchase' : 'Pick a purchase'}
      variant="secondary"
      size="sm"
      onPress={() => setPicking(true)}
      testID="money-back-pick"
    />
  );
  const undo = (label: string) => (
    <Button
      label={label}
      variant="secondary"
      size="sm"
      onPress={() => {
        haptic('tap');
        releaseCredit(txn.id);
      }}
      testID="money-back-undo"
    />
  );
  return (
    <VStack gap="sm" testID="money-back">
      {purchase ? (
        <>
          <Text variant="label" tone="muted">
            Came back for
          </Text>
          <SheetRows>
            <PurchaseRow
              purchase={purchase}
              lookups={lookups}
              onPress={() => onOpen(purchase.id)}
            />
          </SheetRows>
          <Text variant="caption" tone="faint">
            {txn.excluded
              ? "You left this out of reports, so it doesn't lower what that purchase cost."
              : `It lowers what that purchase cost, in ${formatShortDate(purchase.date).split(' ')[0]}, and is no income.`}
          </Text>
          <HStack gap="sm" wrap>
            {another}
            {undo('Unlink')}
          </HStack>
        </>
      ) : settled ? (
        <>
          <Text variant="body" testID="money-back-cash">
            Cash back you took out of the card. It is no income.
          </Text>
          <HStack gap="sm" wrap>
            {undo("It isn't cash back")}
            {another}
          </HStack>
        </>
      ) : asks ? (
        <>
          <Banner icon="undo-2">
            <Text variant="bodyStrong">
              {`Which purchase is this ${formatMoney(txn.amount, txn.currency)} for?`}
            </Text>
            <Text variant="caption" tone="muted">
              It lowers what that one cost, in its own month.
            </Text>
          </Banner>
          <SheetRows>
            {likely.map((p) => (
              <PurchaseRow
                key={p.id}
                purchase={p}
                lookups={lookups}
                onPress={() => {
                  haptic('confirm');
                  answerCredit(txn.id, { purchaseId: p.id });
                }}
              />
            ))}
          </SheetRows>
          <OtherAnswers txn={txn}>{another}</OtherAnswers>
        </>
      ) : (
        <>
          <Text variant="body" testID="money-back-none">
            You said this is for no purchase.
          </Text>
          <HStack gap="sm" wrap>
            {another}
            {undo('Ask me again')}
          </HStack>
        </>
      )}
      {opened ? (
        <MoneyBackSheet
          txn={txn}
          visible={picking}
          lookups={lookups}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </VStack>
  );
}

/** What money that came in can be besides one of the purchases shown. */
export function OtherAnswers({
  txn,
  children,
  onDone,
}: {
  txn: Transaction;
  children?: React.ReactNode;
  onDone?: () => void;
}) {
  const say = (as: 'cash_back' | 'none') => () => {
    haptic('confirm');
    answerCredit(txn.id, { as });
    onDone?.();
  };
  return (
    <HStack gap="sm" wrap>
      {children}
      <Button
        label="It's cash back"
        variant="secondary"
        size="sm"
        accessibilityLabel="It's cash back you took out of the card"
        onPress={say('cash_back')}
        testID="money-back-as-cash-back"
      />
      <Button
        label="None of these"
        variant="secondary"
        size="sm"
        accessibilityLabel="It is for none of these purchases"
        onPress={say('none')}
        testID="money-back-as-none"
      />
    </HStack>
  );
}

export function PurchaseRow({
  purchase,
  lookups,
  onPress,
}: {
  purchase: Transaction;
  lookups: Lookups;
  onPress: () => void;
}) {
  const category = purchase.categoryId
    ? lookups.categoriesById.get(purchase.categoryId)
    : undefined;
  return (
    <ListRow
      title={purchase.name}
      subtitle={[
        formatShortDate(purchase.date),
        lookups.accountsById.get(purchase.accountId)?.name,
      ].join(' · ')}
      leading={
        <IconBadge icon={category?.icon ?? 'circle'} color={category?.color ?? 'c12'} size="sm" />
      }
      trailing={<MoneyText amount={purchase.amount} currency={purchase.currency} />}
      showChevron
      dense
      onPress={onPress}
      testID={`money-back-purchase-${purchase.id}`}
    />
  );
}

/** Starts what the section above then shows: money expected for a purchase, or the purchase money is for. */
export function MoneyBackButton({ txn, lookups }: { txn: Transaction; lookups: Lookups }) {
  const [open, setOpen] = useState(false);
  const opened = useOpened(open);
  const close = () => setOpen(false);
  if (txn.splitParentId || txn.kind !== 'regular' || activeLink(txn, lookups) || personOn(txn))
    return null;
  if (txn.amount < 0)
    return (
      <>
        <Button
          label="Money back"
          icon="undo-2"
          variant="secondary"
          size="sm"
          accessibilityLabel="Money back expected for this purchase, such as a card offer"
          onPress={() => setOpen(true)}
          testID="expect-money-back"
        />
        {opened ? <ExpectMoneyBackSheet txn={txn} visible={open} onClose={close} /> : null}
      </>
    );
  const { byCredit, suggestions, forNone } = lookups.moneyBack;
  // The section has its own way in then.
  const shown = byCredit.has(txn.id) || suggestions.has(txn.id) || forNone.has(txn.id);
  return (
    <>
      {shown || txn.pending || whyNoAnswer(txn) !== null ? null : (
        <Button
          label="For a purchase"
          icon="undo-2"
          variant="secondary"
          size="sm"
          accessibilityLabel="This is money back for a purchase, or cash back"
          onPress={() => setOpen(true)}
          testID="money-back-for"
        />
      )}
      {opened ? (
        <MoneyBackSheet txn={txn} visible={open} lookups={lookups} onClose={close} />
      ) : null}
    </>
  );
}
