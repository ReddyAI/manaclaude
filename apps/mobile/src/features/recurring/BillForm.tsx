import { useState } from 'react';
import type { AccountType } from '@manaclaude/shared';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { IconBadge } from '../../design/components/Decor';
import { AmountField, ChipSet, Form, FormGroup, SwitchRow } from '../../design/components/Form';
import { SheetRows } from '../../design/components/SheetActions';
import { useOpened } from '../../design/useOpened';
import { useLookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { CategoryPicker } from '../transactions/CategoryPicker';
import { DetailRow } from '../transactions/DetailRow';
import {
  FREQUENCIES,
  FREQUENCY_LABEL,
  HAND_KIND_LABEL,
  NAME_MAX,
  type HandKind,
  type RecurringDraft,
  type RecurringField,
} from './recurringEdit';

/** Accounts that money for a bill comes out of, and pay comes into. */
const PAYS_BILLS: ReadonlySet<AccountType> = new Set([
  'checking',
  'savings',
  'credit_card',
  'cash',
]);

/** The fields of a bill, subscription or pay: the same for a new one and one you change. */
export function BillForm({
  draft,
  set,
  kinds,
  problemOf,
  accountNote,
  fixedCurrency = false,
  locked = false,
  testID,
}: {
  draft: RecurringDraft;
  set: (patch: Partial<RecurringDraft>) => void;
  /** What it can be: money in never becomes money out. */
  kinds: readonly HandKind[];
  problemOf: (field: RecurringField) => string | undefined;
  accountNote?: string;
  /** Its charges are in this currency already. */
  fixedCurrency?: boolean;
  locked?: boolean;
  /** Goes before the name of each field. */
  testID: string;
}) {
  const data = useFinance();
  const lookups = useLookups();
  const [picking, setPicking] = useState(false);
  const pickOpened = useOpened(picking);
  const accounts = data.accounts.filter(
    (a) => a.id === draft.accountId || (!a.hidden && PAYS_BILLS.has(a.type)),
  );
  const category = draft.categoryId ? lookups.categoriesById.get(draft.categoryId) : undefined;
  const amount = {
    label: 'Amount each time',
    value: draft.amount,
    onChangeText: (text: string) => set({ amount: text }),
    error: problemOf('amount'),
    editable: !locked,
    testID: `${testID}-amount`,
  };
  return (
    <Form>
      {kinds.length > 1 ? (
        <SegmentedControl
          accessibilityLabel="What it is"
          value={draft.kind}
          onChange={(kind) => set({ kind })}
          options={kinds.map((k) => ({ value: k, label: HAND_KIND_LABEL[k] }))}
        />
      ) : null}
      <TextField
        label="Name"
        value={draft.name}
        onChangeText={(name) => set({ name })}
        maxLength={NAME_MAX}
        placeholder="Streamflix"
        error={problemOf('name')}
        editable={!locked}
        testID={`${testID}-name`}
      />
      {fixedCurrency ? (
        <TextField
          {...amount}
          label={`${amount.label} (${draft.currency})`}
          keyboardType="decimal-pad"
        />
      ) : (
        <AmountField
          {...amount}
          currency={draft.currency}
          onCurrency={(currency) => set({ currency })}
        />
      )}
      <FormGroup label="How often">
        <ChipSet>
          {FREQUENCIES.map((f) => (
            <Chip
              key={f}
              label={FREQUENCY_LABEL[f]}
              selected={draft.frequency === f}
              onPress={() => set({ frequency: f })}
              testID={`${testID}-frequency-${f}`}
            />
          ))}
        </ChipSet>
      </FormGroup>
      <DateField
        label="Next date (optional)"
        value={draft.nextDueDate}
        onChange={(nextDueDate) => set({ nextDueDate })}
        optional
        error={problemOf('nextDueDate')}
        disabled={locked}
        testID={`${testID}-date`}
      />
      <SheetRows>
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
          testID={`${testID}-category`}
        />
      </SheetRows>
      <FormGroup
        label={draft.kind === 'income' ? 'Paid into (optional)' : 'Paid from (optional)'}
        note={accountNote}
      >
        <ChipSet>
          {accounts.map((a) => (
            <Chip
              key={a.id}
              label={a.name}
              selected={draft.accountId === a.id}
              onPress={() => set({ accountId: draft.accountId === a.id ? null : a.id })}
              testID={`${testID}-account-${a.id}`}
            />
          ))}
        </ChipSet>
      </FormGroup>
      <SwitchRow
        title="The amount changes each time"
        note={'Shown as "about" this amount, like electricity.'}
        value={draft.isVariable}
        onValueChange={(isVariable) => set({ isVariable })}
        testID={`${testID}-variable`}
      />
      {pickOpened ? (
        <CategoryPicker
          visible={picking}
          onClose={() => setPicking(false)}
          selectedId={draft.categoryId}
          kinds={draft.kind === 'income' ? ['income'] : ['expense']}
          onPick={(c) => {
            set({ categoryId: c.id });
            setPicking(false);
          }}
        />
      ) : null}
    </Form>
  );
}
