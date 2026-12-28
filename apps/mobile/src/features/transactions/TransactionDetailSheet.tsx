import { useState } from 'react';
import {
  canBeCharge,
  formatMoney,
  formatShortDate,
  isPersonTag,
  personOn,
  reportTreatment,
  whyNotShared,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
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
import { useBills } from '../../data/bills';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import type { Lookups } from '../../data/selectors';
import { Amount } from '../currency/Amount';
import { goTo } from '../../navigation/navigate';
import { addCashTransaction, pickCategory, setReviewed, undoSplit } from './actions';
import { isHandEnteredCash } from './cashDelete';
import { CategoryPicker } from './CategoryPicker';
import { DetailRow } from './DetailRow';
import { ListRow } from '../../design/components/ListRow';
import {
  activeLink,
  categoryTarget,
  costOf,
  ownPart,
  suggestedLink,
  transferTitle,
} from './display';
import { editedText, kindLabel } from './edit';
import { EditTransactionSheet, type EditPart } from './EditTransactionSheet';
import { whyNoSplit } from './handSplit';
import { MoneyBackButton, MoneyBackSection } from './MoneyBackSection';
import { LOW_CONFIDENCE } from './reviewQueue';
import { ReceiptSection } from './ReceiptSection';
import { SplitSheet } from './SplitSheet';
import { ItemHistory } from '../activity/ItemHistory';
import { OrderItemsSection } from '../orders/OrderItemsSection';
import { BillPickSheet } from '../recurring/BillPickSheet';
import { billOf } from '../recurring/pickBill';
import { PaidBackSheet } from '../sharing/PaidBackSheet';
import { SharedSection } from '../sharing/SharedSection';
import { ShareSheet } from '../sharing/ShareSheet';
import { LinkTransferButton, TransferSection } from './TransferSection';
import { useCashDelete, type CashDeleted } from './useCashDelete';

const BILL_LABEL: Record<RecurringItem['kind'], string> = {
  subscription: 'Subscription',
  bill: 'Bill',
  income: 'Income',
  transfer: 'Repeats',
};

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
  openedFrom,
}: {
  txn: Transaction | null;
  lookups: Lookups;
  onClose: () => void;
  /** The page it is opened on, so a link back to that page only closes it. */
  openedFrom?: string;
}) {
  const data = useFinance();
  const bills = useBills();
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState<EditPart | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [paidBack, setPaidBack] = useState(false);
  const [billing, setBilling] = useState(false);
  /** The tags of a shared purchase are those of your part of it. */
  const [editingTags, setEditingTags] = useState(false);
  const pickOpened = useOpened(picking);
  const editOpened = useOpened(editing !== null);
  const splitOpened = useOpened(splitting);
  const shareOpened = useOpened(sharing);
  const paidBackOpened = useOpened(paidBack);
  const billOpened = useOpened(billing);
  const { sharing: shareChoices } = useSettings();
  const [deleted, setDeleted] = useState<{ id: string; outcome: CashDeleted } | null>(null);
  const [again, setAgain] = useState<string | null>(null);
  /** The part, or the whole, that was opened from the transaction this sheet is about. */
  const [step, setStep] = useState<{ from: string; to: string } | null>(null);
  if (!txn && step) setStep(null);
  if (!txn && again) setAgain(null);
  const stepped = txn && step?.from === txn.id ? lookups.transactionsById.get(step.to) : undefined;
  const gone = deleted && txn && deleted.id === txn.id ? deleted.outcome : null;
  const current = txn ? (stepped ?? lookups.transactionsById.get(txn.id) ?? txn) : null;
  const go = (to: string) => {
    if (!txn) return;
    haptic('selection');
    setAgain(null);
    setStep(to === txn.id ? null : { from: txn.id, to });
  };
  // The edit form belongs to the transaction it was opened on.
  if ((!current || gone) && editing) setEditing(null);
  if ((!current || gone) && picking) setPicking(false);
  if ((!current || gone) && splitting) setSplitting(false);
  if ((!current || gone) && sharing) setSharing(false);
  if ((!current || gone) && paidBack) setPaidBack(false);
  if ((!current || gone) && billing) setBilling(false);
  const edit = (part: EditPart) => {
    setEditingTags(part === 'tags');
    setEditing(part);
  };
  const cash = useCashDelete(current, (outcome) => {
    if (current) setDeleted({ id: current.id, outcome });
  });
  const link = current ? activeLink(current, lookups) : null;
  const suggestion = current ? suggestedLink(current, lookups) : null;
  const children = current?.isSplitParent
    ? data.transactions
        .filter((t) => t.splitParentId === current.id)
        // Their ids end in 1, 2, 3; the list itself runs newest first.
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    : [];
  const receipt = current?.receiptId
    ? data.receipts.find((r) => r.id === current.receiptId)
    : undefined;
  const shared = current ? lookups.shared.purchases.get(current.id) : undefined;
  const looked = current ? lookups.review.of(current) : { state: 'done' as const };
  // Which purchase it is for is asked further down, beside the purchases.
  const why =
    looked.state === 'ask' && looked.question?.reason !== 'money_back'
      ? looked.question?.text
      : undefined;
  const cost = current && current.amount < 0 ? costOf(current, lookups) : null;
  const target = current ? categoryTarget(current, lookups) : null;
  const tagged = current ? (ownPart(current, lookups) ?? current) : null;
  const category = target?.categoryId ? lookups.categoriesById.get(target.categoryId) : undefined;
  const waiting = shareChoices?.waiting.some((w) => w.transactionId === current?.id) ?? false;
  const canShare = current !== null && !waiting && whyNotShared(current) === null;
  // Money that came in is shared only when it is a refund.
  const isCost =
    current !== null &&
    (current.amount < 0 || reportTreatment(current, lookups.treatment).kind === 'spending');
  const account = current ? lookups.accountsById.get(current.accountId) : undefined;
  const bill = current ? billOf(bills, current) : undefined;
  // Cash you typed in has no bank behind it, and all of it is yours.
  const byHand = current !== null && isHandEnteredCash(current, data);
  const bank = current && !byHand ? bankText(current) : null;
  const whole = current?.splitParentId
    ? lookups.transactionsById.get(current.splitParentId)
    : undefined;
  const edited = current && !byHand ? editedText(current) : null;
  const canRepeat =
    current !== null &&
    current.categoryId !== null &&
    !current.isSplitParent &&
    !current.splitParentId &&
    byHand;
  const repeat = () => {
    if (!current?.categoryId) return;
    haptic('confirm');
    addCashTransaction({
      accountId: current.accountId,
      amount: Math.abs(current.amount),
      direction: current.amount < 0 ? 'expense' : 'income',
      categoryId: current.categoryId,
      name: current.name,
    });
    setAgain(current.id);
  };
  const tags = tagged?.tagIds
    .filter((id) => !isPersonTag(id))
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
              {shared && shared.mine.length > 0 ? (
                <Text variant="bodyStrong" numeric testID="your-share">
                  {`Your share is ${formatMoney(Math.abs(shared.myAmount), current.currency)}`}
                </Text>
              ) : null}
              {cost && cost.back > 0 ? (
                <Text variant="bodyStrong" numeric testID="real-cost">
                  {`It cost you ${formatMoney(Math.abs(cost.amount), current.currency)}`}
                </Text>
              ) : null}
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
                ) : looked.state === 'ask' ? (
                  <Badge label="To review" tone="accent" />
                ) : looked.state === 'filed' ? (
                  <Badge label="Filed by the app" tone="neutral" />
                ) : null}
                {current.aiCategoryConfidence !== null ? (
                  <Badge
                    label={`AI ${Math.round(current.aiCategoryConfidence * 100)}%`}
                    tone={current.aiCategoryConfidence < LOW_CONFIDENCE ? 'pending' : 'neutral'}
                    icon="sparkles"
                  />
                ) : null}
              </HStack>
            </VStack>

            {why ? (
              <Text variant="body" tone="muted" align="center" testID="review-why">
                {why}
              </Text>
            ) : null}

            <SheetRows>
              {target ? (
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
              ) : null}
              {tagged?.isSplitParent ? null : (
                <DetailRow
                  label="Tags"
                  value={tags || null}
                  empty="Add a tag"
                  onPress={() => edit('tags')}
                  testID="change-tags"
                />
              )}
              <DetailRow
                label="Notes"
                value={current.notes || null}
                empty="Add a note"
                onPress={() => edit('notes')}
                testID="change-notes"
              />
              {bill ? (
                <DetailRow
                  label={BILL_LABEL[bill.kind]}
                  value={bill.name}
                  onPress={() => {
                    const path = `/recurring/${bill.id}`;
                    onClose();
                    if (path !== openedFrom) goTo(path);
                  }}
                  action="Open"
                  testID="open-bill"
                />
              ) : null}
              {current.kind === 'regular' || personOn(current) ? null : (
                <DetailRow label="Kind" value={kindLabel(current.kind)} />
              )}
              {whole ? (
                <DetailRow
                  label="Part of"
                  value={`${whole.name}, ${formatMoney(Math.abs(whole.amount), whole.currency)}`}
                  onPress={() => go(whole.id)}
                  action="Open"
                  testID="open-whole"
                />
              ) : null}
              {bank ? <DetailRow label="Bank text" value={bank} /> : null}
              {edited ? (
                <DetailRow label="Changed by you" value={edited} testID="changed-by-you" />
              ) : null}
            </SheetRows>

            <TransferSection txn={current} link={link} suggestion={suggestion} lookups={lookups} />

            <MoneyBackSection key={current.id} txn={current} lookups={lookups} onOpen={go} />

            <SharedSection
              txn={current}
              lookups={lookups}
              onChange={() => setSharing(true)}
              onOpenPart={go}
              onOpenPerson={(person) => {
                onClose();
                goTo(`/shared/${person}`);
              }}
            />

            {children.length > 0 && !shared ? (
              <VStack gap="sm" testID="split-children">
                <Text variant="label" tone="muted">
                  Split into
                </Text>
                <SheetRows>
                  {children.map((c) => {
                    const own = c.categoryId ? lookups.categoriesById.get(c.categoryId) : undefined;
                    return (
                      <ListRow
                        key={c.id}
                        title={own?.name ?? 'Uncategorized'}
                        subtitle={c.notes ?? undefined}
                        leading={
                          <IconBadge
                            icon={own?.icon ?? 'circle'}
                            color={own?.color ?? 'c12'}
                            size="sm"
                          />
                        }
                        trailing={<MoneyText amount={c.amount} currency={c.currency} />}
                        showChevron
                        dense
                        onPress={() => go(c.id)}
                        testID={`split-part-${c.id}`}
                      />
                    );
                  })}
                </SheetRows>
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

            <OrderItemsSection
              txn={current}
              merchant={
                current.merchantId ? lookups.merchantsById.get(current.merchantId)?.name : undefined
              }
            />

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
                  onPress={() => edit('all')}
                  testID="edit-transaction"
                />
                {canShare && isCost ? (
                  <Button
                    label="Share"
                    icon="users"
                    variant="secondary"
                    size="sm"
                    accessibilityLabel="Share the cost with other people"
                    onPress={() => setSharing(true)}
                    testID="share-transaction"
                  />
                ) : null}
                {canShare && current.amount > 0 ? (
                  <Button
                    label="Paid back"
                    icon="hand-coins"
                    variant="secondary"
                    size="sm"
                    accessibilityLabel="Someone paid you back with this"
                    onPress={() => setPaidBack(true)}
                    testID="paid-back"
                  />
                ) : null}
                {whyNoSplit(current) === null ? (
                  <Button
                    label="Split"
                    icon="split"
                    variant="secondary"
                    size="sm"
                    onPress={() => setSplitting(true)}
                    testID="split-transaction"
                  />
                ) : null}
                {bill || canBeCharge(current) ? (
                  <Button
                    label={bill ? 'Change bill' : 'It repeats'}
                    icon="repeat"
                    variant="secondary"
                    size="sm"
                    accessibilityLabel={
                      bill
                        ? 'Change which bill this is part of'
                        : 'It repeats: make it part of a bill, subscription or pay'
                    }
                    onPress={() => setBilling(true)}
                    testID="pick-bill"
                  />
                ) : null}
                <LinkTransferButton txn={current} link={link} suggestion={suggestion} />
                <MoneyBackButton key={current.id} txn={current} lookups={lookups} />
                {canRepeat ? (
                  <Button
                    label="Add again"
                    icon="copy"
                    variant="secondary"
                    size="sm"
                    accessibilityLabel="Add the same cash entry again, dated today"
                    onPress={repeat}
                    testID="cash-again"
                  />
                ) : null}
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
              {again === current.id ? (
                <Text variant="caption" tone="muted" testID="cash-added-again">
                  Added again, dated today.
                </Text>
              ) : null}
              {cash.todo ? (
                <Text variant="caption" tone="muted" testID="cash-delete-todo">
                  {cash.todo}
                </Text>
              ) : null}
            </VStack>

            <ItemHistory key={`history-${current.id}`} item={current.id} />
          </VStack>
        ) : null}
      </BottomSheet>
      {current && !gone && editOpened ? (
        <EditTransactionSheet
          txn={editingTags && tagged ? tagged : current}
          part={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {current && !gone && shareOpened ? (
        <ShareSheet txn={current} visible={sharing} onClose={() => setSharing(false)} />
      ) : null}
      {current && !gone && paidBackOpened ? (
        <PaidBackSheet txn={current} visible={paidBack} onClose={() => setPaidBack(false)} />
      ) : null}
      {current && !gone && billOpened ? (
        <BillPickSheet txn={current} visible={billing} onClose={() => setBilling(false)} />
      ) : null}
      {current && !gone && splitOpened ? (
        <SplitSheet txn={current} visible={splitting} onClose={() => setSplitting(false)} />
      ) : null}
      {current && !gone && pickOpened ? (
        <CategoryPicker
          visible={picking}
          onClose={() => setPicking(false)}
          selectedId={target?.categoryId}
          onPick={(c) => {
            haptic('confirm');
            pickCategory(current, c.id, lookups);
            setPicking(false);
          }}
        />
      ) : null}
    </>
  );
}
