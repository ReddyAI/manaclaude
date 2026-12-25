import { useState } from 'react';
import { formatMoney, type Alike, type RecurringItem, type Transaction } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { IconBadge } from '../../design/components/Decor';
import { FormGroup } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { SheetActions, SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { useBills } from '../../data/bills';
import { useLookups, useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { tieToBill, untieFromBill } from './actions';
import { AddRecurringSheet } from './AddRecurringSheet';
import { alikeCounts, billOf, draftFrom, pickable, usualAlike } from './pickBill';
import { FREQUENCY_LABEL } from './recurringEdit';

/**
 * Says which bill, subscription or pay a transaction is part of: pick one,
 * then whether others like it belong there too. A new one can be made from it,
 * and one that was put there wrongly is taken off.
 */
export function BillPickSheet({
  txn,
  visible,
  onClose,
}: {
  txn: Transaction;
  visible: boolean;
  onClose: () => void;
}) {
  const data = useFinance();
  const bills = useBills();
  const lookups = useLookups();
  const today = useToday();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [alike, setAlike] = useState<Alike>('all');
  const [adding, setAdding] = useState(false);
  const addOpened = useOpened(adding);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setPicked(null);
      setAlike(usualAlike(txn, data.transactions));
      setAdding(false);
    }
  }
  const now = billOf(bills, txn);
  const choices = pickable(bills.items, txn);
  const bill = choices.find((r) => r.id === picked);
  const income = txn.amount > 0;

  const tie = (id: string, how: Alike) => {
    haptic('confirm');
    tieToBill(id, txn.id, how);
    onClose();
  };
  const iconOf = (r: RecurringItem) => {
    const category = r.categoryId ? lookups.categoriesById.get(r.categoryId) : undefined;
    return (
      <IconBadge icon={category?.icon ?? 'repeat'} color={category?.color ?? 'c1'} size="sm" />
    );
  };

  return (
    <>
      <BottomSheet
        visible={visible && !adding}
        onClose={onClose}
        title={bill ? bill.name : income ? 'Which pay is this?' : 'Which bill is this?'}
        footer={
          bill ? (
            <SheetActions
              aside={
                <Button
                  label="Back"
                  variant="secondary"
                  onPress={() => setPicked(null)}
                  testID="bill-pick-back"
                />
              }
            >
              <Button
                label="Save"
                onPress={() => tie(bill.id, alike)}
                fullWidth
                testID="bill-pick-save"
              />
            </SheetActions>
          ) : now ? (
            <SheetActions>
              <Button
                label={`Take it off ${now.name}`}
                variant="secondary"
                onPress={() => {
                  haptic('confirm');
                  untieFromBill(now.id, txn.id);
                  onClose();
                }}
                fullWidth
                testID="bill-untie"
              />
            </SheetActions>
          ) : undefined
        }
        testID="bill-pick-sheet"
      >
        {bill ? (
          <AlikeChoice bill={bill} txn={txn} value={alike} onChange={setAlike} />
        ) : (
          <SheetRows>
            <ListRow
              title={income ? 'Add as new pay' : 'Add as a new bill or subscription'}
              subtitle="Filled in from this one"
              leading={<IconBadge icon="plus" color="c1" size="sm" />}
              onPress={() => {
                haptic('tap');
                setAdding(true);
              }}
              showChevron
              testID="bill-pick-new"
            />
            {choices.map((r) => (
              <ListRow
                key={r.id}
                title={r.name}
                subtitle={[
                  r.status === 'active' ? null : r.status === 'paused' ? 'Paused' : 'Cancelled',
                  `${r.isVariable ? 'About ' : ''}${formatMoney(Math.abs(r.expectedAmount), r.currency)} ${FREQUENCY_LABEL[r.frequency].toLowerCase()}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                leading={iconOf(r)}
                chosen={r.id === now?.id}
                onPress={() => {
                  haptic('selection');
                  setPicked(r.id);
                }}
                testID={`bill-pick-${r.id}`}
              />
            ))}
          </SheetRows>
        )}
      </BottomSheet>
      {addOpened ? (
        <AddRecurringSheet
          visible={visible && adding}
          onClose={onClose}
          start={() =>
            draftFrom(
              txn,
              data.transactions,
              txn.categoryId ? lookups.categoriesById.get(txn.categoryId) : undefined,
              today,
            )
          }
          onAdded={(item) => tieToBill(item.id, txn.id, usualAlike(txn, data.transactions))}
        />
      ) : null}
    </>
  );
}

const others = (n: number) => (n === 0 ? 'And each new one' : `${n} more so far, and each new one`);

/** Only this charge, or the others like it too. */
function AlikeChoice({
  bill,
  txn,
  value,
  onChange,
}: {
  bill: RecurringItem;
  txn: Transaction;
  value: Alike;
  onChange: (value: Alike) => void;
}) {
  const { transactions } = useFinance();
  const counts = alikeCounts(bill, txn, transactions);
  const about = formatMoney(Math.abs(txn.amount), txn.currency);
  const options: { value: Alike; title: string; note: string }[] = [
    { value: 'all', title: `Every ${txn.name}`, note: others(counts.all) },
    { value: 'about', title: `${txn.name} at about ${about}`, note: others(counts.about) },
    { value: 'none', title: 'Only this one', note: 'The others stay as they are' },
  ];
  return (
    <FormGroup label={`What belongs to ${bill.name}`}>
      <VStack gap="sm">
        <SheetRows>
          {options.map((o) => (
            <ListRow
              key={o.value}
              title={o.title}
              subtitle={o.note}
              chosen={o.value === value}
              onPress={() => {
                haptic('selection');
                onChange(o.value);
              }}
              testID={`bill-alike-${o.value}`}
            />
          ))}
        </SheetRows>
        <Text variant="caption" tone="muted">
          Ones you put on another bill yourself stay there.
        </Text>
      </VStack>
    </FormGroup>
  );
}
