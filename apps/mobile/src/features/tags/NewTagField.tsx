import { useRef, useState } from 'react';
import type { Tag, TagSaveRequest } from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { canSaveToBackend, refreshDataset } from '../../data/backend/sync';
import { getFinance, useFinanceSelector } from '../../data/store';
import { pickColor } from '../planning/goalEdit';
import { nameTaken, newTagId, putTag, putTagInData, sameName, TAG_NAME_MAX } from './actions';

type Pending = { id: string; body: TagSaveRequest };

/**
 * Makes a tag from where one is chosen (a transaction, a rule). A name that
 * is already a tag picks that tag. Otherwise PUT /v1/tags/:id under an id made
 * once per name, so "Try again" after a lost answer sends the same request.
 * With the sample data on screen the tag stays on this phone.
 *
 * With `person` it adds someone you share costs with, who is stored as a tag.
 */
export function NewTagField({
  onMade,
  person = false,
  testID = 'new-tag',
}: {
  /** Called with the tag to select: the new one, or the one that already had the name. */
  onMade: (tag: Tag) => void;
  person?: boolean;
  testID?: string;
}) {
  const tags = useFinanceSelector((d) => d.tags);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [unsure, setUnsure] = useState<Pending | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);

  /** Picks the one that has the name already, unless it is of the other kind. */
  const pickExisting = (existing: Tag) => {
    const taken = nameTaken(existing, person);
    if (taken) {
      haptic('reject');
      setProblem(taken);
      return;
    }
    setName('');
    onMade(existing);
  };

  const send = async (request: Pending) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const tag = canSaveToBackend()
        ? (await putTag(request.id, request.body)).tag
        : { id: request.id, ...request.body };
      putTagInData(tag);
      setUnsure(null);
      setName('');
      haptic('confirm');
      onMade(tag);
    } catch (e) {
      if (isSuperseded(e)) return;
      if (e instanceof BackendError && e.code === 'tag_exists') {
        // Made on another device meanwhile: load it and pick it.
        setUnsure(null);
        await refreshDataset();
        const existing = sameName(getFinance().tags, request.body.name);
        if (existing) pickExisting(existing);
        else setProblem('This name is taken already.');
      } else if (
        e instanceof BackendError &&
        e.code !== 'maintenance' &&
        (e.offline || e.status === 0 || e.status >= 500)
      ) {
        setUnsure(request);
      } else {
        haptic('reject');
        setProblem(errorText(e));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const add = () => {
    const trimmed = name.trim();
    if (!trimmed || busy || unsure) return;
    const existing = sameName(tags, trimmed);
    if (existing) {
      pickExisting(existing);
      return;
    }
    void send({
      id: newTagId(Math.random, person),
      body: { name: trimmed, color: pickColor(tags) },
    });
  };

  return (
    <VStack gap="xs">
      <TextField
        placeholder={person ? 'Name' : 'New tag, such as Trip 2027'}
        accessibilityLabel={person ? 'Name of someone you share with' : 'New tag'}
        value={name}
        onChangeText={(t) => {
          setName(t);
          setProblem(null);
        }}
        onSubmitEditing={add}
        maxLength={TAG_NAME_MAX}
        editable={!busy && !unsure}
        trailing={
          <Button
            label="Add"
            size="sm"
            variant="secondary"
            loading={busy && !unsure}
            disabled={!name.trim() || busy || unsure !== null}
            onPress={add}
            accessibilityLabel={person ? 'Add this person' : 'Add tag'}
            testID={`${testID}-add`}
          />
        }
        testID={`${testID}-name`}
      />
      {unsure ? (
        <VStack gap="xs">
          <Text variant="caption" tone="pending" testID={`${testID}-unsure`}>
            {`Your backend didn't answer, so the app doesn't know whether "${unsure.body.name}" was made. Try again sends the same; it is never made twice.`}
          </Text>
          <HStack>
            <Button
              label="Try again"
              size="sm"
              loading={busy}
              onPress={() => void send(unsure)}
              testID={`${testID}-retry`}
            />
          </HStack>
        </VStack>
      ) : null}
      {problem ? (
        <Text variant="caption" tone="danger" testID={`${testID}-problem`}>
          {`${person ? 'Not added' : 'Not made'}. ${problem}`}
        </Text>
      ) : null}
    </VStack>
  );
}
