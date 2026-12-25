import { useRef, useState } from 'react';
import type { RecurringItem } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { SheetActions, SheetConfirm } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { canSaveToBackend } from '../../data/backend/sync';
import { deleteRecurring } from './actions';

/** Deletes a bill you added yourself. After a lost answer it can be sent again. */
export function DeleteBillSheet({
  item,
  visible,
  onClose,
  onDeleted,
}: {
  item: RecurringItem;
  visible: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);

  const remove = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      if (canSaveToBackend()) await deleteRecurring(item.id);
      haptic('confirm');
      onClose();
      onDeleted();
    } catch (e) {
      if (isSuperseded(e)) return;
      const lost =
        e instanceof BackendError &&
        e.code !== 'maintenance' &&
        (e.offline || e.status === 0 || e.status >= 500);
      setUnsure(lost);
      if (!lost) {
        haptic('reject');
        setProblem(errorText(e));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Delete ${item.name}?`}
      footer={
        unsure ? (
          <SheetActions>
            <Button
              label="Try deleting again"
              variant="danger"
              loading={busy}
              onPress={() => void remove()}
              fullWidth
              testID="recurring-delete"
            />
          </SheetActions>
        ) : (
          <SheetConfirm
            question="Its transactions stay; they stop pointing to it."
            label="Delete"
            loading={busy}
            onConfirm={() => void remove()}
            onKeep={onClose}
            testID="recurring-delete"
          />
        )
      }
      testID="delete-bill-sheet"
    >
      {unsure ? (
        <Text variant="body" tone="pending" testID="recurring-delete-unsure">
          {`Your backend didn't answer, so the app doesn't know whether it was deleted. Deleting again changes nothing twice.`}
        </Text>
      ) : problem ? (
        <Text variant="body" tone="danger" testID="recurring-delete-problem">
          {`Not deleted. ${problem}`}
        </Text>
      ) : (
        <Text variant="body" tone="muted">
          To keep it out of the way without deleting it, archive it.
        </Text>
      )}
    </BottomSheet>
  );
}
