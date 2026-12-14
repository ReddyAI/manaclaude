import { Text } from '../../design/components/Text';
import { VStack } from '../../design/components/Layout';
import { orderForTransaction, useOrders } from './ordersStore';

/**
 * On a transaction's sheet: the items of the Amazon order matched to it, when
 * the orders list has been loaded (Amazon orders screen). Nothing otherwise.
 */
export function OrderItemsSection({ transactionId }: { transactionId: string }) {
  const { orders } = useOrders();
  const order = orderForTransaction(orders, transactionId);
  if (!order) return null;
  return (
    <VStack gap="xs" testID="transaction-order-items">
      <Text variant="label" tone="muted" uppercase>
        Amazon order
      </Text>
      {order.items.map((item, i) => (
        <Text key={i} variant="caption" numberOfLines={2}>
          {item.quantity > 1 ? `${item.title} (x${item.quantity})` : item.title}
        </Text>
      ))}
    </VStack>
  );
}
