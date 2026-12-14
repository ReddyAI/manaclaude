import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  formatMoney,
  formatShortDate,
  orderCandidates,
  type Order,
  type OrderStatus,
  type Transaction,
} from '@manaclaude/shared';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Banner, EmptyState } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { ShowOlder } from '../../data/backend/ShowOlder';
import { useLookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { BackAction } from '../planning/BackAction';
import { pickOrderFile } from './pickOrderFile';
import {
  dismissOrderById,
  importOrderFile,
  loadMoreOrders,
  loadOrders,
  matchOrderTo,
  splitOrderByItem,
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
 * Amazon orders: import Amazon's own order history file, see which card
 * charge each order matched, pick the charge when several fit, and split a
 * charge into one line per item.
 */
export function OrdersScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const state = useOrders();
  const data = useFinance();
  const lookups = useLookups();
  const [pickError, setPickError] = useState<string | null>(null);

  useEffect(() => {
    if (ready) void loadOrders();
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
      <Screen
        title="Amazon orders"
        actions={<BackAction fallback="/transactions" />}
        testID="screen-orders"
      >
        <Card>
          <EmptyState
            icon="cloud-off"
            title="Set up the backend first"
            message="Orders are saved on your backend. Enter its address and your API token in Settings, Backend."
            testID="orders-no-backend"
          />
        </Card>
      </Screen>
    );
  }

  const choose = async () => {
    setPickError(null);
    const picked = await pickOrderFile();
    if (!picked) return;
    if ('error' in picked) {
      setPickError(picked.error);
      return;
    }
    haptic('tap');
    await importOrderFile(picked.text);
  };

  const counts = state.counts;
  const importing = state.importing;
  return (
    <Screen
      title="Amazon orders"
      actions={
        <HStack gap="xs">
          <IconButton
            icon="refresh-cw"
            accessibilityLabel="Reload the orders"
            onPress={() => void loadOrders({ fresh: true })}
            testID="orders-reload"
          />
          <BackAction fallback="/transactions" />
        </HStack>
      }
      testID="screen-orders"
    >
      <Card>
        <VStack gap="sm">
          <Text variant="caption" tone="muted">
            On Amazon, open Account, then Request your data, and ask for Your Orders. Amazon emails
            a zip; open it and choose Retail.OrderHistory.1.csv. Only order numbers, dates, item
            names and amounts are sent to your backend. Target has no order file, so it is not here
            yet.
          </Text>
          <HStack>
            <Button
              label="Choose Amazon order file"
              icon="file-up"
              loading={importing !== null}
              disabled={importing !== null}
              onPress={() => void choose()}
              testID="orders-choose-file"
            />
          </HStack>
          {importing ? (
            <Text variant="caption" tone="muted" testID="orders-importing">
              {`Sending ${importing.sent.toLocaleString('en-US')} of ${importing.total.toLocaleString('en-US')} orders...`}
            </Text>
          ) : null}
        </VStack>
      </Card>

      {pickError || state.importError ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="orders-import-error">
            {pickError ?? state.importError}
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
            message="Choose the order file above. Orders are matched to your card charges by amount and date."
            testID="orders-empty"
          />
        </Card>
      ) : (
        <>
          <Section title="Needs a look" count={counts?.ambiguous} testID="orders-ambiguous">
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
          </Section>
          <Section title="Matched" count={counts?.matched} testID="orders-matched">
            {groups.matched.map((o) => (
              <MatchedOrder
                key={o.id}
                order={o}
                charge={lookups.transactionsById.get(o.matchedTransactionId ?? '') ?? null}
                busy={state.busyId === o.id}
              />
            ))}
          </Section>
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
    </Screen>
  );
}

function Section({
  title,
  count,
  children,
  testID,
}: {
  title: string;
  count: number | undefined;
  children: ReactNode[];
  testID: string;
}) {
  if (children.length === 0) return null;
  return (
    <VStack gap="sm" testID={testID}>
      <Text variant="label" tone="muted" uppercase>
        {`${title} · ${count ?? children.length}`}
      </Text>
      {children}
    </VStack>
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
          {`${formatShortDate(order.orderedOn)} · ${order.externalOrderId}`}
        </Text>
      </VStack>
      <MoneyText amount={order.total} currency={order.currency} />
    </HStack>
  );
}

function DismissButton({ order, busy }: { order: Order; busy: boolean }) {
  return (
    <Button
      label="Dismiss"
      variant="ghost"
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
    <Card>
      <VStack gap="sm" testID={`order-${order.id}`}>
        <OrderHeading order={order} />
        <Text variant="caption" tone="muted">
          {candidates.length > 0
            ? 'More than one charge fits. Which one is this order?'
            : 'More than one charge fit, but they are not on this phone yet. Pull to refresh your transactions.'}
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
    </Card>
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
  return (
    <Card>
      <VStack gap="sm" testID={`order-${order.id}`}>
        <OrderHeading order={order} />
        <Text variant="caption" tone="muted" testID={`order-charge-${order.id}`}>
          {charge
            ? `Charged ${formatShortDate(charge.date)}, ${formatMoney(-charge.amount, charge.currency)}`
            : 'Matched to a charge that is not on this phone yet.'}
        </Text>
        <HStack gap="sm" wrap>
          {order.items.length > 1 ? (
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
          <DismissButton order={order} busy={busy} />
        </HStack>
      </VStack>
    </Card>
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
    <VStack gap="sm" testID={testID}>
      <Text variant="label" tone="muted" uppercase>
        {`${title} · ${count ?? orders.length}`}
      </Text>
      {note ? (
        <Text variant="caption" tone="muted">
          {note}
        </Text>
      ) : null}
      <Card padding="none">
        {shown.map((o) => (
          <ListRow
            key={o.id}
            title={orderTitle(o)}
            subtitle={`${formatShortDate(o.orderedOn)} · ${formatMoney(o.total, o.currency)}${
              o.status === 'applied' ? ' · split by item' : ''
            }`}
            trailing={
              dismiss ? (
                <IconButton
                  icon="x"
                  accessibilityLabel={`Dismiss order ${o.externalOrderId}`}
                  onPress={() => void dismissOrderById(o.id)}
                  testID={`order-dismiss-${o.id}`}
                />
              ) : undefined
            }
            testID={`order-${o.id}`}
          />
        ))}
      </Card>
      {orders.length > FIRST_ROWS ? (
        <HStack>
          <Button
            label={all ? 'Show fewer' : `Show all ${orders.length}`}
            size="sm"
            variant="ghost"
            onPress={() => setAll(!all)}
            testID={`${testID}-all`}
          />
        </HStack>
      ) : null}
    </VStack>
  );
}
