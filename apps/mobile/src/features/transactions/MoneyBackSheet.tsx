import { useMemo, useState } from 'react';
import {
  addDays,
  formatMoney,
  likelyPurchases,
  whyNotBack,
  type Transaction,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { TextField } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { VStack } from '../../design/components/Layout';
import { SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import type { Lookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { answerCredit } from './actions';
import { compareNewestFirst } from './display';
import { OtherAnswers, PurchaseRow } from './MoneyBackSection';

const SHOWN = 20;
/** A search goes further back than the likely ones, and into your other accounts. */
const SEARCH_DAYS = 400;

/** Picks the purchase that money came back for. */
export function MoneyBackSheet({
  txn,
  visible,
  lookups,
  onClose,
}: {
  txn: Transaction;
  visible: boolean;
  lookups: Lookups;
  onClose: () => void;
}) {
  const data = useFinance();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(visible);
  if (visible !== open) {
    setOpen(visible);
    if (visible) setQuery('');
  }
  const words = query.trim().toLowerCase();
  const purchases = useMemo(() => {
    if (!visible) return [];
    if (words === '')
      return likelyPurchases(txn, data.transactions, data.categories, lookups.moneyBack)
        .slice(0, SHOWN)
        .map((l) => l.txn);
    const from = addDays(txn.date, -SEARCH_DAYS);
    return data.transactions
      .filter(
        (t) =>
          t.date >= from &&
          t.date <= txn.date &&
          `${t.name} ${t.rawName}`.toLowerCase().includes(words) &&
          whyNotBack(
            t,
            txn.amount,
            txn.currency,
            (lookups.moneyBack.byPurchase.get(t.id) ?? []).filter((m) => m.creditId !== txn.id),
          ) === null,
      )
      .sort(compareNewestFirst)
      .slice(0, SHOWN);
  }, [visible, words, txn, data, lookups]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`What is this ${formatMoney(txn.amount, txn.currency)} for?`}
      testID="money-back-sheet"
    >
      <VStack gap="md">
        <Text variant="caption" tone="muted">
          The purchase then counts for what it really cost, in its own month, and this is no income.
        </Text>
        <TextField
          value={query}
          onChangeText={setQuery}
          icon="search"
          placeholder="Find a purchase"
          accessibilityLabel="Find a purchase"
          testID="money-back-search"
        />
        {purchases.length === 0 ? (
          <EmptyState
            icon="search"
            title="No purchase found"
            message={
              words === ''
                ? 'Nothing on this account in the four months before cost that much. Search to look further back and in other accounts.'
                : 'No purchase with that name cost at least this much.'
            }
          />
        ) : (
          <SheetRows>
            {purchases.map((p) => (
              <PurchaseRow
                key={p.id}
                purchase={p}
                lookups={lookups}
                onPress={() => {
                  haptic('confirm');
                  answerCredit(txn.id, { purchaseId: p.id });
                  onClose();
                }}
              />
            ))}
          </SheetRows>
        )}
        <OtherAnswers txn={txn} onDone={onClose} />
      </VStack>
    </BottomSheet>
  );
}
