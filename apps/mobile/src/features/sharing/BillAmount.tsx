import { formatMoney, type MinorUnits, type RecurringItem } from '@manaclaude/shared';
import { VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { Amount } from '../currency/Amount';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';

/** What the bank takes for a bill, and under it your part when the bill is shared. */
export function BillAmount({
  item,
  amount = item.expectedAmount,
  mine,
  align = 'right',
}: {
  item: Pick<RecurringItem, 'id' | 'expectedAmount' | 'currency'>;
  /** The charge itself, for one that went through. */
  amount?: MinorUnits;
  mine: MinorUnits | undefined;
  align?: 'left' | 'right';
}) {
  const { present } = useMoneyDisplay();
  const whole = <Amount amount={amount} currency={item.currency} colorize="flow" align={align} />;
  if (mine === undefined) return whole;
  const { main } = present(Math.abs(mine), item.currency);
  return (
    <VStack gap="none" align={align === 'right' ? 'flex-end' : 'flex-start'}>
      {whole}
      <Text
        variant="caption"
        tone="muted"
        numeric
        numberOfLines={1}
        testID={`bill-mine-${item.id}`}
      >
        {`yours ${formatMoney(main.amount, main.currency)}`}
      </Text>
    </VStack>
  );
}
