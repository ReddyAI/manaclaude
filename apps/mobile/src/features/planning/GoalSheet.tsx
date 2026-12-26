import { useRef, useState } from 'react';
import type { Goal, GoalSaveRequest } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { AmountField, ChipSet, Form, FormGroup } from '../../design/components/Form';
import { FieldsToFix, SheetActions, SheetConfirm } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { canSaveToBackend } from '../../data/backend/sync';
import { useSettings } from '../../data/settingsStore';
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
  const { primaryCurrency } = useSettings();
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
      setId(goal?.id ?? newGoalId());
      setDraft(goal ? draftFromGoal(goal) : newGoalDraft(primaryCurrency, data.goals));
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
  const choices = goalAccounts(data.accounts, draft.kind, draft.accountIds);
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

  const footer = unsure ? (
    <SheetActions
      note={
        <Text variant="body" tone="pending" testID="goal-unsure">
          {unsure.kind === 'save'
            ? "Your backend didn't answer, so the app doesn't know whether the goal was saved. Try again sends exactly the same goal; if the first try saved it, nothing is saved twice."
            : "Your backend didn't answer, so the app doesn't know whether the goal was deleted. Try again asks once more; deleting twice changes nothing."}
        </Text>
      }
    >
      <Button
        label="Try again"
        loading={busy !== null}
        onPress={() => void send(unsure)}
        fullWidth
        testID="goal-retry"
      />
    </SheetActions>
  ) : goal && confirmDelete ? (
    <SheetConfirm
      question={`Delete "${goal.name}" for good? Your accounts and transactions stay as they are.`}
      label="Delete"
      loading={busy === 'delete'}
      onConfirm={remove}
      onKeep={() => setConfirmDelete(false)}
      testID="goal-delete"
    />
  ) : (
    <SheetActions
      note={
        <>
          <FieldsToFix show={tried && !check.body} />
          {problem ? (
            <Text variant="body" tone="danger" testID="goal-problem">
              {`Not saved. ${problem}`}
            </Text>
          ) : null}
          {!canSaveToBackend() ? (
            <Text variant="caption" tone="muted" testID="goal-local">
              Sample data is on screen, so this change stays on this phone until your backend is set
              up.
            </Text>
          ) : null}
        </>
      }
      aside={
        goal ? (
          <Button
            label="Delete"
            variant="danger"
            disabled={busy !== null}
            onPress={remove}
            testID="goal-delete"
          />
        ) : null
      }
    >
      <Button
        label={goal ? 'Save' : 'Add goal'}
        loading={busy === 'save'}
        disabled={busy !== null}
        onPress={save}
        fullWidth
        testID="goal-save"
      />
    </SheetActions>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={goal ? 'Change goal' : 'Add a goal'}
      footer={footer}
      testID="goal-sheet"
    >
      <Form>
        <TextField
          label="Name"
          value={draft.name}
          onChangeText={(name) => set({ name })}
          maxLength={NAME_MAX}
          error={show('name')}
          editable={!locked}
          testID="goal-name"
        />
        <FormGroup label="What it is">
          <SegmentedControl
            accessibilityLabel="What the goal is"
            value={draft.kind}
            onChange={(kind) => set({ kind })}
            options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
          />
        </FormGroup>
        <AmountField
          label="Target"
          value={draft.target}
          onChangeText={(target) => set({ target })}
          currency={draft.currency}
          onCurrency={(currency) => set({ currency })}
          currencyLabel="Goal currency"
          error={show('target')}
          editable={!locked}
          testID="goal-target"
        />
        <DateField
          label="Target date (optional)"
          value={draft.targetDate}
          onChange={(targetDate) => set({ targetDate })}
          optional
          error={show('targetDate')}
          disabled={locked}
          testID="goal-date"
        />
        <FormGroup
          label={
            draft.kind === 'debt_payoff' ? 'What it pays off' : 'Accounts that count toward it'
          }
          note={
            choices.length === 0
              ? draft.kind === 'debt_payoff'
                ? 'No card or loan yet.'
                : 'No accounts yet.'
              : draft.accountIds.length > 0
                ? "Progress is these accounts' balances today, converted to the goal's currency."
                : 'With no account, progress is the amount you type below.'
          }
        >
          <ChipSet>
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
          </ChipSet>
        </FormGroup>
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
      </Form>
    </BottomSheet>
  );
}
