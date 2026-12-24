import { useMemo } from 'react';
import { View } from 'react-native';
import { formatShortDate, summarizePosition, type Holding } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Badge } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Text } from '../../design/components/Text';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { Amount } from '../currency/Amount';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { pct, qty } from './assetClass';

/** One position: what it cost, the gain so far, and every lot it was bought in. */
export function LotsSheet({
  holding: open,
  onClose,
}: {
  holding: Holding | null;
  onClose: () => void;
}) {
  const data = useFinance();
  const today = useToday();
  const display = useMoneyDisplay();
  const currency = display.reportCurrency;
  const openSecurity = open ? data.securities.find((s) => s.id === open.securityId) : undefined;
  const openSummary = useMemo(
    () => (open ? summarizePosition(open, data.taxLots, today) : null),
    [open, data.taxLots, today],
  );
  const conv = (amount: number, from: string) => display.convert(amount, from, currency) ?? 0;
  return (
    <BottomSheet
      visible={open !== null}
      onClose={onClose}
      title={openSecurity ? `${openSecurity.symbol} lots` : 'Lots'}
      scrollable
      testID="lots-sheet"
    >
      {open && openSummary ? (
        <VStack gap="sm">
          {openSummary.costKnown ? (
            <>
              <HStack justify="space-between">
                <VStack gap="xxs">
                  <Text variant="label" tone="muted">
                    Cost basis
                  </Text>
                  <Amount
                    amount={openSummary.costBasis}
                    currency={open.currency}
                    align="left"
                    format={{ cents: 'never' }}
                    testID="position-cost"
                  />
                </VStack>
                <VStack gap="xxs" align="flex-end">
                  <Text variant="label" tone="muted">
                    Unrealized {pct(openSummary.unrealizedPct)}
                  </Text>
                  <Amount
                    amount={openSummary.unrealized}
                    currency={open.currency}
                    colorize="signed"
                    format={{ cents: 'never', sign: 'always' }}
                    testID="position-unrealized"
                  />
                </VStack>
              </HStack>
              <HStack justify="space-between">
                <Text variant="caption" tone="muted">
                  Long term
                </Text>
                <MoneyText
                  amount={conv(openSummary.longTermUnrealized, open.currency)}
                  currency={currency}
                  size="small"
                  colorize="signed"
                  format={{ cents: 'never', sign: 'always' }}
                />
              </HStack>
              <HStack justify="space-between">
                <Text variant="caption" tone="muted">
                  Short term
                </Text>
                <MoneyText
                  amount={conv(openSummary.shortTermUnrealized, open.currency)}
                  currency={currency}
                  size="small"
                  colorize="signed"
                  format={{ cents: 'never', sign: 'always' }}
                />
              </HStack>
            </>
          ) : (
            <Text variant="body" tone="muted" testID="position-cost-unknown">
              {`What ${openSecurity?.symbol ?? 'this'} cost isn't known: this account doesn't share it. So there's no gain to show.`}
            </Text>
          )}
          {display.convert(0, open.currency, currency) === null ? (
            <Text variant="caption" tone="muted" testID="position-no-rate">
              {`There is no ${open.currency} to ${currency} exchange rate yet, so the ${currency} amounts below add nothing and show 0. Refresh rates in Settings, Exchange rates.`}
            </Text>
          ) : null}
          <HStack style={styles.lotHeader}>
            {['Acquired', 'Qty', 'Cost', 'Gain / loss', 'Term'].map((h) => (
              <Text key={h} variant="micro" tone="muted" uppercase style={styles.lotCell}>
                {h}
              </Text>
            ))}
          </HStack>
          {openSummary.lots.map(({ lot, perf }) => (
            <View key={lot.id} testID={`lot-${lot.id}`}>
              <HStack style={styles.lotRow}>
                <Text variant="caption" numeric style={styles.lotCell}>
                  {formatShortDate(lot.acquiredOn, today)}
                </Text>
                <Text variant="caption" numeric style={styles.lotCell}>
                  {qty(lot.quantity)}
                </Text>
                <View style={styles.lotCell}>
                  <MoneyText
                    amount={conv(lot.costBasis, lot.currency)}
                    currency={currency}
                    size="small"
                    format={{ cents: 'never' }}
                  />
                </View>
                <View style={styles.lotCell}>
                  <MoneyText
                    amount={conv(perf.gain, lot.currency)}
                    currency={currency}
                    size="small"
                    colorize="signed"
                    format={{ cents: 'never', sign: 'always' }}
                  />
                  <Text variant="micro" tone="muted" numeric>
                    {pct(perf.gainPct)}
                  </Text>
                </View>
                <View style={styles.lotCell}>
                  <Badge label={perf.term} tone={perf.term === 'long' ? 'income' : 'neutral'} />
                </View>
              </HStack>
            </View>
          ))}
          <Text variant="caption" tone="faint">
            {openSummary.lotSource === 'broker'
              ? 'Lots from the broker.'
              : openSummary.lotSource === 'derived'
                ? 'Lots derived from buys and sells, first in first out.'
                : 'No lot detail for this position.'}
          </Text>
        </VStack>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  lotHeader: {
    paddingVertical: theme.space.xs,
    borderBottomWidth: theme.size.hairline,
    borderColor: theme.colors.border,
  },
  lotRow: { paddingVertical: theme.space.xs, alignItems: 'center' },
  lotCell: { flex: 1 },
}));
