import { useRef, useState } from 'react';
import { View } from 'react-native';
import type { Goal, GoalSaveRequest } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { canSaveToBackend } from '../../data/backend/sync';
import { useFinance } from '../../data/store';
import { dropGoalFromData, putGoal, putGoalInData, removeGoal } from './actions';
import {
  checkGoal,
  draftFromGoal,
  goalAccounts,
  goalFrom,
  KIND_LABEL,
  KINDS,
  NAME_MAX,
  newGoalDraft,
  newGoalId,
  type GoalDraft,
} from './goalEdit';

/** A request whose answer was lost: "Try again" sends exactly this. */
type Unsure = { kind: 'save'; id: string; body: GoalSaveRequest } | { kind: 'delete'; id: string };

/**
 * No answer, a timeout or a server error: the Worker may or may not have it.
 * A pause for a backup or an update is a clear refusal, not a lost answer.
 */
function lostAnswer(e: unknown): boolean {
  if (!(e instanceof BackendError)) return false;
  if (e.code === 'maintenance' || e.code === 'not_configured') return false;
  return e.offline || e.status === 0 || e.status >= 500;
}

/**
 * Making or changing a goal, or deleting it (Planning). Saving sends the whole
 * goal to PUT /v1/goals/:id under an id made once per new goal, so "Try again"
 * after a lost answer sends the identical request and never makes a second
 * goal. With the sample data on screen, the change stays on this phone.
 */
export function GoalSheet({
  goal,
  visible,
  onClose,
}: {
  /** null for a new goal. */
  goal: Goal | null;
  visible: boolean;
  onClose: () => void;
}) {
  const data = useFinance();
  const config = useBackendConfig();
  const [shownKey, setShownKey] = useState('');
  const [id, setId] = useState('');
  const [draft, setDraft] = useState<GoalDraft>(() => newGoalDraft('USD', []));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [unsure, setUnsure] = useState<Unsure | null>(null);
  // Set at the moment of a tap, so a fast second tap cannot send twice.
  const sending = useRef(false);

  // A new opening, another goal or another backend starts from a fresh form.
  const key = visible ? `${goal?.id ?? 'new'}|${config.scope}` : '';
  if (key !== shownKey) {
    setShownKey(key);
    if (key) {
      const currency = data.settings.displayCurrencyMode === 'INR' ? 'INR' : 'USD';
      setId(goal?.id ?? newGoalId());
      setDraft(goal ? draftFromGoal(goal) : newGoalDraft(currency, data.goals));
      setTried(false);
      setBusy(null);
      setConfirmDelete(false);
      setProblem(null);
      setUnsure(null);
    }
  }

  const check = checkGoal(draft);
  const show = (field: keyof typeof check.problems) => (tried ? check.problems[field] : undefined);
  const set = (patch: Partial<GoalDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setConfirmDelete(false);
  };
  const choices = goalAccounts(data.accounts);
  const locked = unsure !== null || busy !== null;

  const send = async (request: Unsure) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(request.kind);
    setProblem(null);
    try {
      if (request.kind === 'save') {
        if (canSaveToBackend()) {
          const res = await putGoal(request.id, request.body);
          putGoalInData(res.goal);
        } else putGoalInData(goalFrom(request.id, request.body));
      } else {
        if (canSaveToBackend()) await removeGoal(request.id);
        dropGoalFromData(request.id);
      }
      setUnsure(null);
      haptic('confirm');
      onClose();
    } catch (e) {
      if (isSuperseded(e)) return;
      if (lostAnswer(e)) setUnsure(request);
      else {
        haptic('reject');
        setUnsure(null);
        setProblem(errorText(e));
      }
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };

  const save = () => {
    setTried(true);
    if (!check.body || locked) return;
    void send({ kind: 'save', id, body: check.body });
  };

  const remove = () => {
    if (!goal || locked) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    void send({ kind: 'delete', id: goal.id });
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={goal ? 'Change goal' : 'Add a goal'}
      scrollable
      testID="goal-sheet"
    >
      <VStack gap="md">
        <TextField
          label="Name"
          value={draft.name}
          onChangeText={(name) => set({ name })}
          maxLength={NAME_MAX}
          error={show('name')}
          editable={!locked}
          testID="goal-name"
        />
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            What it is
          </Text>
          <SegmentedControl
            accessibilityLabel="What the goal is"
            value={draft.kind}
            onChange={(kind) => set({ kind })}
            options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
          />
        </VStack>
        <HStack gap="sm" align="flex-start">
          <VStack flex={1}>
            <TextField
              label={`Target (${draft.currency})`}
              value={draft.target}
              onChangeText={(target) => set({ target })}
              keyboardType="decimal-pad"
              error={show('target')}
              editable={!locked}
              testID="goal-target"
            />
          </VStack>
          <VStack gap="xs">
            <Text variant="label" tone="muted">
              Currency
            </Text>
            <SegmentedControl
              accessibilityLabel="Goal currency"
              value={draft.currency}
              onChange={(currency) => set({ currency })}
              options={[
                { value: 'USD', label: 'USD' },
                { value: 'INR', label: 'INR' },
              ]}
            />
          </VStack>
        </HStack>
        <TextField
          label="Target date (YYYY-MM-DD, optional)"
          value={draft.targetDate}
          onChangeText={(targetDate) => set({ targetDate })}
          autoCapitalize="none"
          placeholder="2027-12-31"
          error={show('targetDate')}
          editable={!locked}
          testID="goal-date"
        />
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            Accounts that count toward it
          </Text>
          {choices.length === 0 ? (
            <Text variant="caption" tone="muted">
              No accounts yet.
            </Text>
          ) : (
            <View style={styles.chips}>
              {choices.map((a) => {
                const on = draft.accountIds.includes(a.id);
                return (
                  <Chip
                    key={a.id}
                    label={a.name}
                    selected={on}
                    onPress={() =>
                      set({
                        accountIds: on
                          ? draft.accountIds.filter((x) => x !== a.id)
                          : [...draft.accountIds, a.id],
                      })
                    }
                    accessibilityLabel={`${a.name}: ${on ? 'counts toward this goal' : 'does not count'}`}
                    testID={`goal-account-${a.id}`}
                  />
                );
              })}
            </View>
          )}
          <Text variant="caption" tone="muted">
            {draft.accountIds.length > 0
              ? "Progress is these accounts' balances today, converted to the goal's currency."
              : 'With no account, progress is the amount you type below.'}
          </Text>
        </VStack>
        {draft.accountIds.length === 0 ? (
          <TextField
            label={`Saved so far (${draft.currency}, optional)`}
            value={draft.progress}
            onChangeText={(progress) => set({ progress })}
            keyboardType="decimal-pad"
            error={show('progress')}
            editable={!locked}
            testID="goal-progress"
          />
        ) : null}

        {unsure ? (
          <VStack gap="xs">
            <Text variant="body" tone="pending" testID="goal-unsure">
              {unsure.kind === 'save'
                ? "Your backend didn't answer, so the app doesn't know whether the goal was saved. Try again sends exactly the same goal; if the first try saved it, nothing is saved twice."
                : "Your backend didn't answer, so the app doesn't know whether the goal was deleted. Try again asks once more; deleting twice changes nothing."}
            </Text>
            <HStack>
              <Button
                label="Try again"
                size="sm"
                loading={busy !== null}
                onPress={() => void send(unsure)}
                testID="goal-retry"
              />
            </HStack>
          </VStack>
        ) : null}
        {problem ? (
          <Text variant="body" tone="danger" testID="goal-problem">
            {`Not saved. ${problem}`}
          </Text>
        ) : null}

        {!unsure ? (
          <Button
            label={goal ? 'Save changes' : 'Add goal'}
            loading={busy === 'save'}
            disabled={busy !== null}
            onPress={save}
            fullWidth
            testID="goal-save"
          />
        ) : null}
        {goal && !unsure ? (
          <VStack gap="xs">
            <Button
              label={confirmDelete ? `Delete "${goal.name}" for good` : 'Delete goal'}
              variant="danger"
              loading={busy === 'delete'}
              disabled={busy !== null}
              onPress={remove}
              fullWidth
              testID="goal-delete"
            />
            {confirmDelete ? (
              <Text variant="caption" tone="muted" testID="goal-delete-confirm">
                Tap again to delete it. Your accounts and transactions stay as they are.
              </Text>
            ) : null}
          </VStack>
        ) : null}
        {!canSaveToBackend() ? (
          <Text variant="caption" tone="muted" testID="goal-local">
            Sample data is on screen, so this change stays on this phone until your backend is set
            up.
          </Text>
        ) : null}
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs },
}));
