import type { CurrencyCode, MinorUnits } from '@manaclaude/shared';
import { memo } from 'react';
import { useUnistyles } from 'react-native-unistyles';
import { ProgressBar } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { goTo } from '../../navigation/navigate';

/** Money in and out this month on one scale, and the way to the cash-flow report. */
export const CashFlowEntry = memo(function CashFlowEntry({
  income,
  spending,
  currency,
}: {
  income: MinorUnits;
  spending: MinorUnits;
  currency: CurrencyCode;
}) {
  const { theme } = useUnistyles();
  const top = Math.max(1, income, spending);
  const net = income - spending;
  const line = (label: string, value: MinorUnits, color: string) => (
    <VStack gap="xs">
      <HStack justify="space-between">
        <Text variant="body">{label}</Text>
        <MoneyText amount={value} currency={currency} format={{ cents: 'never' }} />
      </HStack>
      <ProgressBar value={value / top} color={color} accessibilityLabel={label} />
    </VStack>
  );
  return (
    <Section
      title="Cash flow"
      onPressTitle={() => goTo('/reports')}
      trailing={
        <MoneyText
          amount={net}
          currency={currency}
          size="small"
          colorize="signed"
          format={{ cents: 'never', sign: 'always' }}
        />
      }
      padded
      testID="cash-flow-entry"
    >
      <VStack gap="md">
        {line('Money in', income, theme.colors.income)}
        {line('Money out', spending, theme.colors.spending)}
      </VStack>
    </Section>
  );
});
