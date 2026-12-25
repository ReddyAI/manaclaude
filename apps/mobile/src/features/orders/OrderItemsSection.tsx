import { useEffect } from 'react';
import { StyleSheet } from 'react-native-unistyles';
import {
  formatShortDate,
  itemsForCharge,
  looksLikeShop,
  ORDER_SOURCES,
  orderNumber,
  orderSplitLines,
  SHOP_NAME,
  type Transaction,
} from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useBackendConfig } from '../../data/backend/config';
import {
  canSplit,
  loadOrderOf,
  orderForTransaction,
  splitOrderByItem,
  useOrders,
} from './ordersStore';

/**
 * On a charge's sheet: what was bought, from the shop order matched to it, each
 * item with its share of tax and shipping, and a button that splits the charge
 * that way. Nothing when no order belongs to it.
 */
export function OrderItemsSection({
  txn,
  merchant,
}: {
  txn: Transaction;
  /** The merchant's name, which can say more than the bank's text. */
  merchant?: string;
}) {
  const { orders, byCharge, busyId, failedId, actionError } = useOrders();
  const { scope } = useBackendConfig();
  // Only a charge that looks like one of the shops is worth asking about.
  const ofShop = ORDER_SOURCES.some((source) =>
    [txn.name, txn.rawName, merchant].some((text) => looksLikeShop(source, text)),
  );
  const looksUp = ofShop && txn.amount < 0 && !txn.splitParentId;
  useEffect(() => {
    if (looksUp) void loadOrderOf(txn.id);
  }, [looksUp, txn.id, scope]);

  const order = orderForTransaction(orders, txn.id) ?? byCharge[txn.id];
  if (!order) return null;
  const about = `${formatShortDate(order.orderedOn)} · ${orderNumber(order.externalOrderId)}`;
  const lines = orderSplitLines(itemsForCharge(order, -txn.amount), -txn.amount, null);
  // Split by item, its lines are on the sheet already.
  const listed = !(order.status === 'applied' && txn.isSplitParent);
  return (
    <VStack gap="sm" testID="transaction-order-items">
      <VStack gap="xxs">
        <Text variant="label" tone="muted">
          {`${SHOP_NAME[order.source]} order`}
        </Text>
        <Text variant="caption" tone="muted" testID="transaction-order-about">
          {about}
        </Text>
      </VStack>
      {listed
        ? lines.map((line, i) => (
            <HStack key={i} gap="lg" align="flex-start">
              <Text variant="body" numberOfLines={2} style={styles.item}>
                {line.name}
              </Text>
              {lines.length > 1 ? (
                <MoneyText amount={line.amount} currency={txn.currency} size="medium" />
              ) : null}
            </HStack>
          ))
        : null}
      {canSplit(order, txn) ? (
        <HStack>
          <Button
            label="Split by item"
            icon="split"
            variant="secondary"
            size="sm"
            loading={busyId === order.id}
            onPress={() => {
              haptic('confirm');
              void splitOrderByItem(order.id);
            }}
            testID="transaction-order-split"
          />
        </HStack>
      ) : null}
      {failedId === order.id && actionError ? (
        <Text variant="caption" tone="danger" testID="transaction-order-problem">
          {actionError}
        </Text>
      ) : null}
    </VStack>
  );
}

const styles = StyleSheet.create({
  item: { flex: 1 },
});
