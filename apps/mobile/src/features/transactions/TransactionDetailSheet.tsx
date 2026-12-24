import { useState } from 'react';
import { formatShortDate, type Transaction } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Badge } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { Divider, HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { SheetActions, SheetConfirm, SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { useFinance } from '../../data/store';
import type { Lookups } from '../../data/selectors';
import { Amount } from '../currency/Amount';
import { goTo } from '../../navigation/navigate';
import { setCategory, setReviewed, undoSplit } from './actions';
import { CategoryPicker } from './CategoryPicker';
import { DetailRow } from './DetailRow';
import { activeLink, suggestedLink, transferTitle } from './display';
import { kindLabel } from './edit';
import { EditTransactionSheet, type EditPart } from './EditTransactionSheet';
import { LOW_CONFIDENCE } from './reviewQueue';
import { ReceiptSection } from './ReceiptSection';
import { OrderItemsSection } from '../orders/OrderItemsSection';
import { LinkTransferButton, TransferSection } from './TransferSection';
import { useCashDelete, type CashDeleted } from './useCashDelete';

/** The bank's own text, when it says more than the name does. */
function bankText(txn: Transaction): string | null {
  const same = txn.rawName.trim().toLowerCase() === txn.name.trim().toLowerCase();
  return same ? null : txn.rawName;
}

/**
 * Transaction detail (session A): the amount, what can be changed as tappable
 * rows, a linked transfer with both sides, the receipt with its line items,
 * and "Mark reviewed" always in reach at the foot.
 */
export function TransactionDetailSheet({
  txn,
  lookups,
  onClose,
}: {
  txn: Transaction | null;
  lookups: Lookups;
  onClose: () => void;
}) {
  const data = useFinance();
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<EditPart | null>(null);
  const pickOpened = useOpened(picking);
  const editOpened = useOpened(editing !== null);
  const [deleted, setDeleted] = useState<{ id: string; outcome: CashDeleted } | null>(null);
  const gone = deleted && txn && deleted.id === txn.id ? deleted.outcome : null;
  const current = txn ? (lookups.transactionsById.get(txn.id) ?? txn) : null;
  // The edit form belongs to the transaction it was opened on.
  if ((!current || gone) && editing) setEditing(null);
  if ((!current || gone) && picking) setPicking(false);
  const cash = useCashDelete(current, (outcome) => {
    if (current) setDeleted({ id: current.id, outcome });
  });
  const link = current ? activeLink(current, lookups) : null;
  const suggestion = current ? suggestedLink(current, lookups) : null;
  const children = current?.isSplitParent
    ? data.transactions.filter((t) => t.splitParentId === current.id)
    : [];
  const receipt = current?.receiptId
    ? data.receipts.find((r) => r.id === current.receiptId)
    : undefined;
  const category = current?.categoryId ? lookups.categoriesById.get(current.categoryId) : undefined;
  const account = current ? lookups.accountsById.get(current.accountId) : undefined;
  const bank = current ? bankText(current) : null;
  const tags = current?.tagIds
    .map((id) => data.tags.find((t) => t.id === id)?.name ?? 'A tag not on this device')
    .join(', ');

  const footer = gone ? (
    <SheetActions>
      <Button label="Done" onPress={onClose} fullWidth testID="cash-deleted-done" />
    </SheetActions>
  ) : !current ? null : cash.asking ? (
    <SheetConfirm
      question={`Delete "${current.name}" from your backend for good? The cash balance moves back by what this entry did to it. Its receipt, if any, is kept.`}
      label="Delete"
      loading={cash.busy}
      onConfirm={cash.confirm}
      onKeep={cash.keep}
      testID="cash-delete-confirm"
      questionTestID="cash-delete-ask"
    />
  ) : cash.unsure ? (
    <SheetActions
      note={
        <Text variant="caption" tone="danger" testID="cash-delete-unsure">
          {cash.unsure}
        </Text>
      }
    >
      <Button
        label="Check again"
        variant="secondary"
        loading={cash.busy}
        onPress={cash.checkAgain}
        fullWidth
        testID="cash-delete-check"
      />
    </SheetActions>
  ) : (
    <SheetActions
      note={
        cash.refusal ? (
          <Text variant="caption" tone="danger" testID="cash-delete-refused">
            {cash.refusal}
          </Text>
        ) : null
      }
    >
      <Button
        label={current.reviewed ? 'Mark as not reviewed' : 'Mark reviewed'}
        icon={current.reviewed ? undefined : 'check'}
        variant={current.reviewed ? 'secondary' : 'primary'}
        onPress={() => {
          if (!current.reviewed) haptic('confirm');
          setReviewed(current.id, !current.reviewed);
        }}
        fullWidth
        testID="toggle-reviewed"
      />
    </SheetActions>
  );

  return (
    <>
      <BottomSheet
        visible={current !== null}
        onClose={onClose}
        title={
          gone
            ? 'Cash entry deleted'
            : current
              ? link
                ? transferTitle(link, lookups)
                : current.name
              : ''
        }
        placement="drawer"
        footer={footer}
        testID="transaction-detail"
      >
        {gone ? (
          <VStack gap="md" testID="cash-deleted">
            <Text variant="body" testID="cash-deleted-text">
              {gone.text}
            </Text>
            {gone.receipts > 0 ? (
              <VStack gap="sm">
                <Text variant="body" tone="muted">
                  {gone.receipts === 1
                    ? 'Its receipt is kept and now waits to be attached to another transaction.'
                    : `Its ${gone.receipts} receipts are kept and now wait to be attached to another transaction.`}
                </Text>
                <HStack>
                  <Button
                    label="Receipts to attach"
                    icon="receipt"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      onClose();
                      goTo('/transactions/receipts');
                    }}
                    testID="cash-deleted-receipts"
                  />
                </HStack>
              </VStack>
            ) : null}
          </VStack>
        ) : current ? (
          <VStack gap="lg">
            <VStack gap="xs" align="center">
              <Amount
                amount={current.amount}
                currency={current.currency}
                date={current.date}
                size="large"
                colorize="flow"
                align="center"
              />
              {current.originalCurrency !== current.currency ? (
                <Text variant="caption" tone="muted" numeric>
                  Charged as{' '}
                  <MoneyText
                    amount={current.originalAmount}
                    currency={current.originalCurrency}
                    size="small"
                    tone="muted"
                  />
                </Text>
              ) : null}
              <Text variant="caption" tone="muted" align="center" testID="transaction-when-where">
                {[formatShortDate(current.date), account?.name ?? 'Unknown account'].join(' · ')}
              </Text>
              <HStack gap="xs" wrap justify="center">
                {current.pending ? <Badge label="Pending" tone="pending" /> : null}
                {current.excluded ? <Badge label="Left out of reports" tone="neutral" /> : null}
                {current.reviewed ? (
                  <Badge label="Reviewed" tone="income" icon="check" />
                ) : (
                  <Badge label="To review" tone="accent" />
                )}
                {current.aiCategoryConfidence !== null ? (
                  <Badge
                    label={`AI ${Math.round(current.aiCategoryConfidence * 100)}%`}
                    tone={current.aiCategoryConfidence < LOW_CONFIDENCE ? 'pending' : 'neutral'}
                    icon="sparkles"
                  />
                ) : null}
              </HStack>
            </VStack>

            <SheetRows>
              {link || current.isSplitParent ? null : (
                <DetailRow
                  label="Category"
                  value={category?.name ?? null}
                  empty="Pick a category"
                  leading={
                    category ? (
                      <IconBadge icon={category.icon} color={category.color} size="sm" />
                    ) : undefined
                  }
                  onPress={() => setPicking(true)}
                  testID="change-category"
                />
              )}
              {current.isSplitParent ? null : (
                <DetailRow
                  label="Tags"
                  value={tags || null}
                  empty="Add a tag"
                  onPress={() => setEditing('tags')}
                  testID="change-tags"
                />
              )}
              <DetailRow
                label="Notes"
                value={current.notes || null}
                empty="Add a note"
                onPress={() => setEditing('notes')}
                testID="change-notes"
              />
              {current.kind === 'regular' ? null : (
                <DetailRow label="Kind" value={kindLabel(current.kind)} />
              )}
              {bank ? <DetailRow label="Bank text" value={bank} /> : null}
            </SheetRows>

            <TransferSection txn={current} link={link} suggestion={suggestion} lookups={lookups} />

            {children.length > 0 ? (
              <VStack gap="sm" testID="split-children">
                <Text variant="label" tone="muted">
                  Split into
                </Text>
                {children.map((c) => (
                  <HStack key={c.id} justify="space-between">
                    <VStack flex={1}>
                      <Text variant="body">
                        {lookups.categoriesById.get(c.categoryId ?? '')?.name ?? c.name}
                      </Text>
                      {c.notes ? (
                        <Text variant="caption" tone="muted" numberOfLines={1}>
                          {c.notes}
                        </Text>
                      ) : null}
                    </VStack>
                    <MoneyText amount={c.amount} currency={c.currency} />
                  </HStack>
                ))}
                <HStack>
                  <Button
                    label="Undo split"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      haptic('tap');
                      undoSplit(current.id);
                    }}
                    testID="undo-split"
                  />
                </HStack>
              </VStack>
            ) : null}

            <OrderItemsSection transactionId={current.id} />

            {!link && !current.splitParentId ? (
              <ReceiptSection txn={current} receipt={receipt} />
            ) : null}

            <Divider />
            <VStack gap="sm">
              <HStack gap="sm" wrap>
                <Button
                  label="Edit"
                  icon="pencil"
                  variant="secondary"
                  size="sm"
                  onPress={() => setEditing('all')}
                  testID="edit-transaction"
                />
                <LinkTransferButton txn={current} link={link} suggestion={suggestion} />
                {cash.offer && !cash.asking ? (
                  <Button
                    label="Delete"
                    variant="danger"
                    size="sm"
                    onPress={() => {
                      haptic('tap');
                      cash.ask();
                    }}
                    testID="cash-delete-start"
                  />
                ) : null}
              </HStack>
              {cash.todo ? (
                <Text variant="caption" tone="muted" testID="cash-delete-todo">
                  {cash.todo}
                </Text>
              ) : null}
            </VStack>
          </VStack>
        ) : null}
      </BottomSheet>
      {current && !gone && editOpened ? (
        <EditTransactionSheet txn={current} part={editing} onClose={() => setEditing(null)} />
      ) : null}
      {current && !gone && pickOpened ? (
        <CategoryPicker
          visible={picking}
          onClose={() => setPicking(false)}
          selectedId={current.categoryId}
          onPick={(c) => {
            haptic('confirm');
            setCategory(current.id, c.id);
            setPicking(false);
          }}
        />
      ) : null}
    </>
  );
}
