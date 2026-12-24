import { useRef, useState } from 'react';
import type { AccountType, RecurringCreateRequest } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { AmountField, ChipSet, Form, FormGroup, SwitchRow } from '../../design/components/Form';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { canSaveToBackend } from '../../data/backend/sync';
import { useFinance } from '../../data/store';
import { createRecurring, putRecurringInData } from './actions';
import {
  checkRecurring,
  FREQUENCIES,
  FREQUENCY_LABEL,
  HAND_KIND_LABEL,
  HAND_KINDS,
  itemFrom,
  NAME_MAX,
  newRecurringDraft,
  newRecurringId,
  type RecurringDraft,
} from './recurringEdit';

/** Accounts that money for a bill comes out of, and pay comes into. */
const PAYS_BILLS: ReadonlySet<AccountType> = new Set([
  'checking',
  'savings',
  'credit_card',
  'cash',
]);

/**
 * A bill, subscription or income added by hand (POST /v1/recurring). The id
 * is made once per opening, so "Try again" after a lost answer sends the same
 * request and never makes a second one. The Worker later matches it to its
 * transactions when every word of its name is in the bank's description.
 */
export function AddRecurringSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const data = useFinance();
  const config = useBackendConfig();
  const [shownKey, setShownKey] = useState('');
  const [id, setId] = useState('');
  const [draft, setDraft] = useState<RecurringDraft>(() => newRecurringDraft('USD'));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unsure, setUnsure] = useState<RecurringCreateRequest | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);

  const key = visible ? `new|${config.scope}` : '';
  if (key !== shownKey) {
    setShownKey(key);
    if (key) {
      setId(newRecurringId());
      setDraft(newRecurringDraft(data.settings.displayCurrencyMode === 'INR' ? 'INR' : 'USD'));
      setTried(false);
      setBusy(false);
      setUnsure(null);
      setProblem(null);
    }
  }

  const check = checkRecurring(id, draft);
  const show = (f: keyof typeof check.problems) => (tried ? check.problems[f] : undefined);
  const set = (patch: Partial<RecurringDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const locked = busy || unsure !== null;
  const accounts = data.accounts.filter((a) => !a.hidden && PAYS_BILLS.has(a.type));

  const send = async (body: RecurringCreateRequest) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const item = canSaveToBackend() ? (await createRecurring(body)).recurring : itemFrom(body);
      putRecurringInData(item);
      setUnsure(null);
      haptic('confirm');
      onClose();
    } catch (e) {
      if (isSuperseded(e)) return;
      if (
        e instanceof BackendError &&
        e.code !== 'maintenance' &&
        (e.offline || e.status === 0 || e.status >= 500)
      )
        setUnsure(body);
      else {
        haptic('reject');
        setProblem(errorText(e));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const save = () => {
    setTried(true);
    if (!check.body || locked) return;
    void send(check.body);
  };

  const footer = unsure ? (
    <SheetActions
      note={
        <Text variant="body" tone="pending" testID="add-recurring-unsure">
          {`Your backend didn't answer, so the app doesn't know whether "${unsure.name}" was added. Try again sends the same; it is never added twice.`}
        </Text>
      }
    >
      <Button
        label="Try again"
        loading={busy}
        onPress={() => void send(unsure)}
        fullWidth
        testID="add-recurring-retry"
      />
    </SheetActions>
  ) : (
    <SheetActions
      note={
        <>
          <FieldsToFix show={tried && Object.values(check.problems).some(Boolean)} />
          {problem ? (
            <Text variant="body" tone="danger" testID="add-recurring-problem">
              {`Not added. ${problem}`}
            </Text>
          ) : null}
          {!canSaveToBackend() ? (
            <Text variant="caption" tone="muted" testID="add-recurring-local">
              Sample data is on screen, so this stays on this phone until your backend is set up.
            </Text>
          ) : null}
        </>
      }
    >
      <Button
        label="Add"
        loading={busy}
        disabled={busy}
        onPress={save}
        fullWidth
        testID="add-recurring-save"
      />
    </SheetActions>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Add a bill or subscription"
      footer={footer}
      testID="add-recurring-sheet"
    >
      <Form>
        <SegmentedControl
          accessibilityLabel="What it is"
          value={draft.kind}
          onChange={(kind) => set({ kind })}
          options={HAND_KINDS.map((k) => ({ value: k, label: HAND_KIND_LABEL[k] }))}
        />
        <TextField
          label="Name"
          value={draft.name}
          onChangeText={(name) => set({ name })}
          maxLength={NAME_MAX}
          placeholder="Streamflix"
          error={show('name')}
          editable={!locked}
          testID="add-recurring-name"
        />
        <AmountField
          label="Amount each time"
          value={draft.amount}
          onChangeText={(amount) => set({ amount })}
          currency={draft.currency}
          onCurrency={(currency) => set({ currency })}
          error={show('amount')}
          editable={!locked}
          testID="add-recurring-amount"
        />
        <FormGroup label="How often">
          <ChipSet>
            {FREQUENCIES.map((f) => (
              <Chip
                key={f}
                label={FREQUENCY_LABEL[f]}
                selected={draft.frequency === f}
                onPress={() => set({ frequency: f })}
                testID={`add-recurring-frequency-${f}`}
              />
            ))}
          </ChipSet>
        </FormGroup>
        <DateField
          label="Next date (optional)"
          value={draft.nextDueDate}
          onChange={(nextDueDate) => set({ nextDueDate })}
          optional
          error={show('nextDueDate')}
          disabled={locked}
          testID="add-recurring-date"
        />
        <FormGroup
          label={draft.kind === 'income' ? 'Paid into (optional)' : 'Paid from (optional)'}
          note={`With an account, your backend can match it to that account's transactions when every word of the name is in the bank's description.`}
        >
          <ChipSet>
            {accounts.map((a) => (
              <Chip
                key={a.id}
                label={a.name}
                selected={draft.accountId === a.id}
                onPress={() => set({ accountId: draft.accountId === a.id ? null : a.id })}
                testID={`add-recurring-account-${a.id}`}
              />
            ))}
          </ChipSet>
        </FormGroup>
        <SwitchRow
          title="The amount changes each time"
          note={'Shown as "about" this amount, like electricity.'}
          value={draft.isVariable}
          onValueChange={(isVariable) => set({ isVariable })}
          testID="add-recurring-variable"
        />
      </Form>
    </BottomSheet>
  );
}
