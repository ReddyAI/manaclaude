import { useState } from 'react';
import type { RecurringItem } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { haptic } from '../../design/haptics';
import { editRecurring } from './actions';
import { BillForm } from './BillForm';
import { changedFields, draftOf, type RecurringDraft } from './recurringEdit';

/** Changes a bill, subscription or pay. Only what you changed is sent. */
export function EditBillSheet({
  item,
  visible,
  onClose,
}: {
  item: RecurringItem;
  visible: boolean;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<RecurringDraft>(() => draftOf(item));
  const [tried, setTried] = useState(false);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setDraft(draftOf(item));
      setTried(false);
    }
  }
  const { fields, problems } = changedFields(item, draft);
  const save = () => {
    setTried(true);
    if (!fields) return;
    haptic('confirm');
    editRecurring(item.id, fields);
    onClose();
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Change ${item.name}`}
      footer={
        <SheetActions note={<FieldsToFix show={tried && fields === null} />}>
          <Button label="Save" onPress={save} fullWidth testID="edit-bill-save" />
        </SheetActions>
      }
      testID="edit-bill-sheet"
    >
      <BillForm
        draft={draft}
        set={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        kinds={item.expectedAmount > 0 ? ['income'] : ['subscription', 'bill']}
        problemOf={(f) => (tried ? problems[f] : undefined)}
        accountNote="An amount or a date you set here holds until the next charge, which says what it really was."
        fixedCurrency
        testID="edit-bill"
      />
    </BottomSheet>
  );
}
