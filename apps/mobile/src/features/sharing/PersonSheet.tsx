import { useState } from 'react';
import type { Tag } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { Form } from '../../design/components/Form';
import { SheetActions, SheetConfirm } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useFinanceSelector } from '../../data/store';
import { nameTaken, sameName, TAG_NAME_MAX } from '../tags/actions';
import { removePerson, renamePerson } from './actions';

/** Someone's name, and a way to remove them while nothing is on their account. */
export function PersonSheet({
  person,
  used,
  visible,
  onClose,
  onRemove,
  onRemoved,
}: {
  person: Tag;
  /** There is something on their account, which would be left without a name. */
  used: boolean;
  visible: boolean;
  onClose: () => void;
  /** They are about to go. */
  onRemove: () => void;
  onRemoved: () => void;
}) {
  const tags = useFinanceSelector((d) => d.tags);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(person.name);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setName(person.name);
      setAsking(false);
      setProblem(null);
    }
  }
  const trimmed = name.trim();
  const clash = trimmed
    ? sameName(
        tags.filter((t) => t.id !== person.id),
        trimmed,
      )
    : undefined;
  const run = async (work: () => Promise<void>, then: () => void) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
      haptic('confirm');
      then();
    } catch (e) {
      if (!isSuperseded(e)) setProblem(errorText(e));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Change person"
      footer={
        asking ? (
          <SheetConfirm
            question={`Remove ${person.name}? What you always share with them stops. This can't be undone.`}
            label="Remove"
            loading={busy}
            onConfirm={() => {
              onRemove();
              void run(() => removePerson(person.id), onRemoved);
            }}
            onKeep={() => setAsking(false)}
            testID="person-remove-confirm"
            questionTestID="person-remove-ask"
          />
        ) : (
          <SheetActions
            note={
              problem ? (
                <Text variant="caption" tone="danger" testID="person-problem">
                  {problem}
                </Text>
              ) : null
            }
            aside={
              used ? null : (
                <Button
                  label="Remove"
                  variant="danger"
                  disabled={busy}
                  onPress={() => {
                    haptic('tap');
                    setAsking(true);
                  }}
                  testID="person-remove"
                />
              )
            }
          >
            <Button
              label="Save"
              disabled={!trimmed || trimmed === person.name || !!clash}
              loading={busy}
              onPress={() => void run(() => renamePerson(person, trimmed), onClose)}
              fullWidth
              testID="person-save"
            />
          </SheetActions>
        )
      }
      testID="person-sheet"
    >
      <Form>
        <TextField
          label="Name"
          value={name}
          onChangeText={setName}
          maxLength={TAG_NAME_MAX}
          error={
            clash
              ? (nameTaken(clash, true) ?? `You already share costs with a "${clash.name}".`)
              : undefined
          }
          testID="person-name"
        />
        {used ? (
          <Text variant="caption" tone="muted">
            {`${person.name} can't be removed while there is anything in your history together.`}
          </Text>
        ) : null}
      </Form>
    </BottomSheet>
  );
}
