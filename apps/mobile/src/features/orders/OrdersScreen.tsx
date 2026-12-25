import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native-unistyles';
import {
  formatMoney,
  formatShortDate,
  orderCandidates,
  orderNumber,
  SHOP_NAME,
  type Order,
  type OrderStatus,
  type Transaction,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Banner, EmptyState, IconBadge } from '../../design/components/Decor';
import { Divided, HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { goTo } from '../../navigation/navigate';
import { NeedsBackend } from '../backend/NeedsBackend';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { ShowOlder } from '../../data/backend/ShowOlder';
import { useLookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { AmazonFileSheet } from './AmazonFileSheet';
import { EXTENSION_ABOUT, linkText } from './extensionText';
import { extensionLink } from './orderKey';
import {
  canSplit,
  dismissOrderById,
  importOrderFile,
  loadMoreOrders,
  loadOrders,
  matchOrderTo,
  splitAllByItem,
  splitOrderByItem,
  stopSplitting,
  useOrders,
  type ImportSummary,
} from './ordersStore';

/** Rows shown per section before "Show all". */
const FIRST_ROWS = 20;

/** "Invented desk lamp and 2 more" */
export function orderTitle(order: Pick<Order, 'items'>): string {
  const first = order.items[0]?.title ?? 'Order';
  const more = order.items.length - 1;
  return more > 0 ? `${first} and ${more} more` : first;
}

/** "Dec 3 · Amazon 112-0000001-0000001" */
function orderLine(order: Order): string {
  return `${formatShortDate(order.orderedOn)} · ${SHOP_NAME[order.source]} ${orderNumber(order.externalOrderId)}`;
}

export function importSummaryText(r: ImportSummary): string {
  const orders = r.orders === 1 ? '1 order' : `${r.orders.toLocaleString('en-US')} orders`;
  const parts = [`${r.new} new`, `${r.updated} updated`];
  if (r.unchanged > 0) parts.push(`${r.unchanged} already there`);
  const skipped =
    r.skipped > 0
      ? ` ${r.skipped} ${r.skipped === 1 ? 'row was' : 'rows were'} left out (cancelled, or no date or amount).`
      : '';
  return `Read ${orders}: ${parts.join(', ')}. Matched ${r.matched}, ${r.ambiguous} need a look, ${r.unmatched} not found yet.${skipped}`;
}

/**
 * Amazon and Target orders, from the Chrome extension or Amazon's own order
 * history file: see which card charge each one matched, pick the charge when
 * several fit, and split charges into one line per item.
 */
export function OrdersScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const state = useOrders();
  const data = useFinance();
  const lookups = useLookups();
  const link = extensionLink.use().value;
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!ready) return;
    void loadOrders();
    void extensionLink.load();
  }, [ready, config.scope]);

  const groups = useMemo(() => {
    const by: Record<OrderStatus, Order[]> = {
      ambiguous: [],
      matched: [],
      unmatched: [],
      applied: [],
      dismissed: [],
    };
    for (const o of state.orders ?? []) by[o.status].push(o);
    return by;
  }, [state.orders]);

  const taken = useMemo(
    () =>
      new Set(
        (state.orders ?? [])
          .filter(
            (o) => (o.status === 'matched' || o.status === 'applied') && o.matchedTransactionId,
          )
          .map((o) => o.matchedTransactionId!),
      ),
    [state.orders],
  );

  if (!ready) {
    return (
      <Screen title="Orders" back="/transactions" width="narrow" testID="screen-orders">
        <NeedsBackend why="Orders are kept on your backend." testID="orders-no-backend" />
      </Screen>
    );
  }

  const chargeOf = (order: Order) =>
    lookups.transactionsById.get(order.matchedTransactionId ?? '') ?? null;
  const splittable = groups.matched.filter((o) => canSplit(o, chargeOf(o))).length;
  const counts = state.counts;
  const { importing, splitting } = state;
  return (
    <Screen
      title="Orders"
      back="/transactions"
      actions={
        <IconButton
          icon="refresh-cw"
          accessibilityLabel="Reload the orders"
          onPress={() => void loadOrders({ fresh: true })}
          testID="orders-reload"
        />
      }
      width="narrow"
      testID="screen-orders"
    >
      <Section title="Add orders" testID="orders-add">
        <ListRow
          title="Chrome extension"
          subtitle={linkText(link) ?? EXTENSION_ABOUT}
          leading={<IconBadge icon="monitor" color="c2" />}
          onPress={() => goTo('/orders/extension')}
          showChevron
          testID="orders-extension"
        />
        <ListRow
          title="Amazon's order file"
          subtitle="All your past Amazon orders at once"
          leading={<IconBadge icon="file-up" color="c5" />}
          onPress={() => setAdding(true)}
          showChevron
          testID="orders-file"
        />
      </Section>
      {importing ? (
        <Text variant="caption" tone="muted" testID="orders-importing">
          {`Sending ${importing.sent.toLocaleString('en-US')} of ${importing.total.toLocaleString('en-US')} orders...`}
        </Text>
      ) : null}

      {state.importError ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="orders-import-error">
            {state.importError}
          </Text>
        </Banner>
      ) : null}
      {state.result ? (
        <Banner tone="accent" icon="check">
          <Text variant="caption" testID="orders-import-result">
            {importSummaryText(state.result)}
          </Text>
        </Banner>
      ) : null}
      {state.error || state.actionError ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="orders-error">
            {state.actionError ?? state.error}
          </Text>
        </Banner>
      ) : null}

      {state.orders === null ? (
        state.loading ? (
          <Text variant="caption" tone="muted" testID="orders-loading">
            Loading...
          </Text>
        ) : null
      ) : state.orders.length === 0 ? (
        <Card>
          <EmptyState
            icon="shopping-bag"
            title="No orders yet"
            message="Add them in one of the two ways above. They're matched to your card charges by amount and date."
            testID="orders-empty"
          />
        </Card>
      ) : (
        <>
          <OrderGroup
            title="Needs a look"
            count={counts?.ambiguous ?? groups.ambiguous.length}
            testID="orders-ambiguous"
          >
            {groups.ambiguous.map((o) => (
              <AmbiguousOrder
                key={o.id}
                order={o}
                candidates={orderCandidates(o, data.transactions, {
                  merchants: lookups.merchantsById,
                  taken,
                })}
                busy={state.busyId === o.id}
                accountName={(t) => lookups.accountsById.get(t.accountId)?.name ?? ''}
              />
            ))}
          </OrderGroup>
          <OrderGroup
            title="Matched"
            count={counts?.matched ?? groups.matched.length}
            action={splittable > 1 && !splitting ? 'Split all' : undefined}
            onAction={() => setAsking(true)}
            testID="orders-matched"
          >
            {splitting ? (
              <HStack justify="space-between" style={styles.order}>
                <Text variant="body" accessibilityLiveRegion="polite" testID="orders-splitting">
                  {splitting.stopping
                    ? 'Stopping after this one...'
                    : `Splitting ${Math.min(splitting.done + 1, splitting.total)} of ${splitting.total}...`}
                </Text>
                <Button
                  label="Stop"
                  variant="secondary"
                  size="sm"
                  disabled={splitting.stopping}
                  onPress={stopSplitting}
                  testID="orders-split-stop"
                />
              </HStack>
            ) : null}
            {groups.matched.map((o) => (
              <MatchedOrder
                key={o.id}
                order={o}
                charge={chargeOf(o)}
                busy={state.busyId === o.id || splitting !== null}
              />
            ))}
          </OrderGroup>
          <CompactSection
            title="Not found yet"
            count={counts?.unmatched}
            orders={groups.unmatched}
            testID="orders-unmatched"
            note="No card charge with this amount from the order day to a week after. It may come with the next sync or import."
            dismiss
          />
          <CompactSection
            title="Done"
            count={counts?.applied}
            orders={groups.applied}
            testID="orders-applied"
          />
          {counts && counts.dismissed > 0 ? (
            <Text variant="caption" tone="muted" testID="orders-dismissed">
              {`${counts.dismissed} dismissed ${counts.dismissed === 1 ? 'order is' : 'orders are'} hidden.`}
            </Text>
          ) : null}
          <ShowOlder
            more={state.nextCursor !== null}
            loading={state.loadingMore}
            onPress={() => void loadMoreOrders()}
            testID="orders-older"
          />
        </>
      )}

      <AmazonFileSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onPicked={(text) => {
          setAdding(false);
          void importOrderFile(text);
        }}
      />
      <BottomSheet
        visible={asking}
        onClose={() => setAsking(false)}
        title={`Split ${splittable} charges by item?`}
        testID="orders-split-ask"
        footer={
          <SheetActions>
            <Button
              label="Split them"
              icon="split"
              onPress={() => {
                haptic('confirm');
                setAsking(false);
                void splitAllByItem();
              }}
              fullWidth
              testID="orders-split-all"
            />
          </SheetActions>
        }
      >
        <Text variant="body">
          {
            "Each charge becomes one line per item, with its share of tax and shipping and a category of its own. A split can be undone on the charge's page."
          }
        </Text>
      </BottomSheet>
    </Screen>
  );
}

/** One group of orders in a card, each with its own buttons. */
function OrderGroup({
  title,
  count,
  action,
  onAction,
  children,
  testID,
}: {
  title: string;
  /** All there are, on this page or not. Nothing is shown at 0. */
  count: number;
  action?: string;
  onAction?: () => void;
  children: ReactNode;
  testID: string;
}) {
  if (count === 0) return null;
  return (
    <Section
      title={title}
      note={String(count)}
      action={action}
      onAction={onAction}
      actionTestID={`${testID}-action`}
      testID={testID}
    >
      <Divided>{children}</Divided>
    </Section>
  );
}

function OrderHeading({ order }: { order: Order }) {
  return (
    <HStack justify="space-between" align="flex-start" gap="sm">
      <VStack flex={1} gap="xxs">
        <Text variant="bodyStrong" numberOfLines={2}>
          {orderTitle(order)}
        </Text>
        <Text variant="caption" tone="muted">
          {orderLine(order)}
        </Text>
      </VStack>
      <MoneyText amount={order.total} currency={order.currency} />
    </HStack>
  );
}

function DismissButton({
  order,
  busy,
  alone = false,
}: {
  order: Order;
  busy: boolean;
  /** The only button of its order, so it needs a shape to be seen as one. */
  alone?: boolean;
}) {
  return (
    <Button
      label="Dismiss"
      variant={alone ? 'secondary' : 'ghost'}
      size="sm"
      disabled={busy}
      onPress={() => void dismissOrderById(order.id)}
      testID={`order-dismiss-${order.id}`}
    />
  );
}

function AmbiguousOrder({
  order,
  candidates,
  busy,
  accountName,
}: {
  order: Order;
  candidates: Transaction[];
  busy: boolean;
  accountName: (t: Transaction) => string;
}) {
  return (
    <VStack gap="sm" style={styles.order} testID={`order-${order.id}`}>
      <OrderHeading order={order} />
      <Text variant="caption" tone="muted">
        {candidates.length > 0
          ? 'More than one charge fits. Which one is this order?'
          : "More than one charge fits, but they aren't on this device yet. Reload your transactions."}
      </Text>
      {candidates.map((t) => (
        <HStack key={t.id} justify="space-between" align="center" gap="sm">
          <VStack flex={1}>
            <Text variant="body" numberOfLines={1}>
              {`${formatShortDate(t.date)} · ${t.name}`}
            </Text>
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {accountName(t)}
            </Text>
          </VStack>
          <MoneyText amount={t.amount} currency={t.currency} />
          <Button
            label="This one"
            size="sm"
            variant="secondary"
            disabled={busy}
            onPress={() => {
              haptic('confirm');
              void matchOrderTo(order.id, t.id);
            }}
            testID={`order-pick-${order.id}-${t.id}`}
          />
        </HStack>
      ))}
      <HStack>
        <DismissButton order={order} busy={busy} />
      </HStack>
    </VStack>
  );
}

function MatchedOrder({
  order,
  charge,
  busy,
}: {
  order: Order;
  charge: Transaction | null;
  busy: boolean;
}) {
  const splits = canSplit(order, charge);
  return (
    <VStack gap="sm" style={styles.order} testID={`order-${order.id}`}>
      <OrderHeading order={order} />
      <Text variant="caption" tone="muted" testID={`order-charge-${order.id}`}>
        {charge
          ? `Charged ${formatShortDate(charge.date)}, ${formatMoney(-charge.amount, charge.currency)}${
              charge.isSplitParent ? ', already split another way' : ''
            }`
          : "Matched to a charge that isn't on this device yet."}
      </Text>
      <HStack gap="sm" wrap>
        {splits ? (
          <Button
            label="Split by item"
            icon="split"
            size="sm"
            variant="secondary"
            loading={busy}
            disabled={busy}
            onPress={() => {
              haptic('confirm');
              void splitOrderByItem(order.id);
            }}
            testID={`order-apply-${order.id}`}
          />
        ) : null}
        {charge ? (
          <Button
            label="Open the charge"
            size="sm"
            variant="secondary"
            onPress={() => goTo(`/transactions/${charge.id}`)}
            testID={`order-open-${order.id}`}
          />
        ) : null}
        <DismissButton order={order} busy={busy} alone={!splits && !charge} />
      </HStack>
    </VStack>
  );
}

function CompactSection({
  title,
  count,
  orders,
  testID,
  note,
  dismiss = false,
}: {
  title: string;
  count: number | undefined;
  orders: Order[];
  testID: string;
  note?: string;
  dismiss?: boolean;
}) {
  const [all, setAll] = useState(false);
  if (orders.length === 0) return null;
  const shown = all ? orders : orders.slice(0, FIRST_ROWS);
  return (
    <Section
      title={title}
      note={String(count ?? orders.length)}
      caption={note}
      action={orders.length > FIRST_ROWS ? (all ? 'Show fewer' : 'See all') : undefined}
      onAction={() => setAll(!all)}
      actionTestID={`${testID}-all`}
      testID={testID}
    >
      {shown.map((o) => (
        <ListRow
          key={o.id}
          title={orderTitle(o)}
          subtitle={`${formatShortDate(o.orderedOn)} · ${SHOP_NAME[o.source]} · ${formatMoney(o.total, o.currency)}${
            o.status === 'applied' ? ' · split by item' : ''
          }`}
          trailing={
            dismiss ? (
              <IconButton
                icon="x"
                accessibilityLabel={`Dismiss order ${orderNumber(o.externalOrderId)}`}
                onPress={() => void dismissOrderById(o.id)}
                testID={`order-dismiss-${o.id}`}
              />
            ) : undefined
          }
          onPress={
            o.status === 'applied' && o.matchedTransactionId
              ? () => goTo(`/transactions/${o.matchedTransactionId}`)
              : undefined
          }
          showChevron={o.status === 'applied'}
          testID={`order-${o.id}`}
        />
      ))}
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  order: { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.md },
}));
