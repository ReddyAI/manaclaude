import type { Transaction } from '@manaclaude/shared';
import { useEffect, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { ChipSet, Form, FormGroup, SwitchRow } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useToday } from '../../data/selectors';
import { useFinanceSelector } from '../../data/store';
import { NewTagField } from '../tags/NewTagField';
import { editTransaction } from './actions';
import { isHandEnteredCash } from './cashDelete';
import {
  checkEdit,
  draftFrom,
  editLocks,
  KIND_OPTIONS,
  NAME_MAX,
  NOTES_MAX,
  type EditDraft,
} from './edit';

/** The whole form, or only the field that was tapped. */
export type EditPart = 'all' | 'tags' | 'notes';

const TITLE: Record<EditPart, string> = {
  all: 'Edit transaction',
  tags: 'Tags',
  notes: 'Notes',
};

/**
 * Change name, date, amount, notes, kind, tags and "left out of reports"
 * (PATCH /v1/transactions/:id). One save sends only what changed.
 */
export function EditTransactionSheet({
  txn,
  part,
  onClose,
}: {
  txn: Transaction;
  /** What to edit; null while it is closed. */
  part: EditPart | null;
  onClose: () => void;
}) {
  const { theme } = useUnistyles();
  const visible = part !== null;
  // The sheet keeps its form while it slides away.
  const [shownPart, setShownPart] = useState<EditPart>(part ?? 'all');
  if (part && part !== shownPart) setShownPart(part);
  const all = shownPart === 'all';
  const notesRef = useRef<TextInputInstance>(null);
  // The keyboard comes up once the sheet has: both at once would stutter.
  useEffect(() => {
    if (part !== 'notes') return undefined;
    const t = setTimeout(() => notesRef.current?.focus(), theme.motion.normal);
    return () => clearTimeout(t);
  }, [part, theme.motion.normal]);

  const tags = useFinanceSelector((d) => d.tags);
  const cashEntry = useFinanceSelector((d) => isHandEnteredCash(txn, d));
  const today = useToday();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<EditDraft>(() => draftFrom(txn));
  const [tried, setTried] = useState(false);
  // A fresh form every time the sheet opens, from the transaction as it is now.
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setDraft(draftFrom(txn));
      setTried(false);
    }
  }

  const locks = editLocks(txn);
  const check = checkEdit(txn, draft, today, tags);
  const changed = check.patch !== null && Object.keys(check.patch).length > 0;
  const set = (patch: Partial<EditDraft>) => setDraft({ ...draft, ...patch });
  const shown = (field: keyof typeof check.problems) =>
    tried || field === 'name' || field === 'notes' ? check.problems[field] : undefined;

  const save = () => {
    setTried(true);
    if (!check.patch || !changed) return;
    haptic('confirm');
    editTransaction(txn.id, check.patch);
    onClose();
  };

  const tagPicker = (
    <>
      {tags.length === 0 ? (
        <Text variant="caption" tone="muted" testID="edit-no-tags">
          No tags yet. Make one below.
        </Text>
      ) : (
        <ChipSet>
          {tags.map((t) => {
            const on = draft.tagIds.includes(t.id);
            return (
              <Chip
                key={t.id}
                label={t.name}
                selected={on}
                onPress={() =>
                  set({
                    tagIds: on ? draft.tagIds.filter((id) => id !== t.id) : [...draft.tagIds, t.id],
                  })
                }
                testID={`edit-tag-${t.id}`}
              />
            );
          })}
        </ChipSet>
      )}
      <NewTagField
        onMade={(tag) => set({ tagIds: [...draft.tagIds.filter((id) => id !== tag.id), tag.id] })}
        testID="edit-new-tag"
      />
    </>
  );
  const notes = (
    <TextField
      label={all ? 'Notes' : undefined}
      accessibilityLabel="Notes"
      value={draft.notes}
      onChangeText={(text) => set({ notes: text })}
      multiline
      maxLength={NOTES_MAX + 50}
      error={shown('notes')}
      inputRef={notesRef}
      testID="edit-notes"
    />
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={TITLE[shownPart]}
      footer={
        <SheetActions
          note={<FieldsToFix show={tried && check.patch === null} />}
          aside={
            <Button label="Cancel" variant="secondary" onPress={onClose} testID="edit-cancel" />
          }
        >
          <Button
            label="Save"
            disabled={!changed && check.patch !== null}
            onPress={save}
            fullWidth
            testID="edit-save"
          />
        </SheetActions>
      }
      testID="edit-transaction-sheet"
    >
      {!all ? (
        shownPart === 'tags' ? (
          <VStack gap="sm">{tagPicker}</VStack>
        ) : (
          notes
        )
      ) : (
        <Form>
          <TextField
            label="Name"
            value={draft.name}
            onChangeText={(name) => set({ name })}
            maxLength={NAME_MAX + 20}
            error={shown('name')}
            testID="edit-name"
          />
          {locks.splitWhole ? (
            <Text variant="caption" tone="muted" testID="edit-split-whole">
              {
                'This transaction is split, so only its name, notes and review state change here. Date, amount, category, kind, tags and "left out" belong to its parts.'
              }
            </Text>
          ) : (
            <>
              <DateField
                label="Date"
                value={draft.date}
                onChange={(date) => set({ date })}
                max={today}
                error={shown('date')}
                testID="edit-date"
              />
              {locks.amount ? (
                <FormGroup label="Amount" note={locks.amount} noteTestID="edit-amount-locked" />
              ) : (
                <VStack gap="sm">
                  <SegmentedControl
                    accessibilityLabel="Money out or in"
                    value={draft.direction}
                    onChange={(direction) => set({ direction })}
                    options={[
                      { value: 'out', label: 'Money out' },
                      { value: 'in', label: 'Money in' },
                    ]}
                  />
                  <TextField
                    label={`Amount (${txn.currency})`}
                    value={draft.amount}
                    onChangeText={(amount) => set({ amount })}
                    keyboardType="decimal-pad"
                    error={shown('amount')}
                    testID="edit-amount"
                  />
                  {txn.originalCurrency !== txn.currency ? (
                    <Text variant="caption" tone="muted">
                      {`The amount charged in ${txn.originalCurrency} stays as it was.`}
                    </Text>
                  ) : null}
                </VStack>
              )}
              <FormGroup label="Kind" note={locks.kind} noteTestID="edit-kind-locked">
                {locks.kind ? null : (
                  <ChipSet>
                    {KIND_OPTIONS.map((k) => (
                      <Chip
                        key={k.kind}
                        label={k.label}
                        selected={draft.kind === k.kind}
                        onPress={() => set({ kind: k.kind })}
                        testID={`edit-kind-${k.kind}`}
                      />
                    ))}
                  </ChipSet>
                )}
              </FormGroup>
              <FormGroup label="Tags">{tagPicker}</FormGroup>
              <SwitchRow
                title="Leave out of reports and budgets"
                note="It stays in the account, but no total counts it."
                value={draft.excluded}
                onValueChange={(excluded) => set({ excluded })}
                testID="edit-excluded"
              />
            </>
          )}
          {notes}
          <Text variant="caption" tone="muted">
            {`What you change stays yours: syncs, imports, rules and the AI won't change it again. ${
              cashEntry
                ? "This is a cash entry typed in by hand, so a new amount moves the wallet's balance by the difference."
                : "Editing an amount doesn't change the account balance."
            }`}
          </Text>
        </Form>
      )}
    </BottomSheet>
  );
}
