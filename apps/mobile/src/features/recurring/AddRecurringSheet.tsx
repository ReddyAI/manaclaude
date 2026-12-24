import { useRef, useState } from 'react';
import { View } from 'react-native';
import type { RecurringCreateRequest } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, Switch, TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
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
  const accounts = data.accounts.filter((a) => !a.hidden);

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

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Add a bill or subscription"
      scrollable
      testID="add-recurring-sheet"
    >
      <VStack gap="md">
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
        <HStack gap="sm" align="flex-start">
          <VStack flex={1}>
            <TextField
              label={draft.kind === 'income' ? 'Amount in' : 'Amount out'}
              value={draft.amount}
              onChangeText={(amount) => set({ amount })}
              keyboardType="decimal-pad"
              error={show('amount')}
              editable={!locked}
              testID="add-recurring-amount"
            />
          </VStack>
          <VStack gap="xs">
            <Text variant="label" tone="muted">
              Currency
            </Text>
            <SegmentedControl
              accessibilityLabel="Currency"
              value={draft.currency}
              onChange={(currency) => set({ currency })}
              options={[
                { value: 'USD', label: 'USD' },
                { value: 'INR', label: 'INR' },
              ]}
            />
          </VStack>
        </HStack>
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            How often
          </Text>
          <View style={styles.chips}>
            {FREQUENCIES.map((f) => (
              <Chip
                key={f}
                label={FREQUENCY_LABEL[f]}
                selected={draft.frequency === f}
                onPress={() => set({ frequency: f })}
                testID={`add-recurring-frequency-${f}`}
              />
            ))}
          </View>
        </VStack>
        <TextField
          label="Next date (YYYY-MM-DD, optional)"
          value={draft.nextDueDate}
          onChangeText={(nextDueDate) => set({ nextDueDate })}
          autoCapitalize="none"
          placeholder="2027-01-15"
          error={show('nextDueDate')}
          editable={!locked}
          testID="add-recurring-date"
        />
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            Paid from (optional)
          </Text>
          <View style={styles.chips}>
            {accounts.map((a) => (
              <Chip
                key={a.id}
                label={a.name}
                selected={draft.accountId === a.id}
                onPress={() => set({ accountId: draft.accountId === a.id ? null : a.id })}
                testID={`add-recurring-account-${a.id}`}
              />
            ))}
          </View>
          <Text variant="caption" tone="muted">
            {`With an account, your backend can match it to that account's transactions when every word of the name is in the bank's description.`}
          </Text>
        </VStack>
        <HStack gap="md" align="center" justify="space-between">
          <View style={styles.flex}>
            <Text variant="bodyStrong">The amount changes each time</Text>
            <Text variant="caption" tone="muted">
              {'Shown as "about" this amount, like electricity.'}
            </Text>
          </View>
          <Switch
            value={draft.isVariable}
            onValueChange={(isVariable) => set({ isVariable })}
            accessibilityLabel="The amount changes each time"
            testID="add-recurring-variable"
          />
        </HStack>

        {unsure ? (
          <VStack gap="xs">
            <Text variant="body" tone="pending" testID="add-recurring-unsure">
              {`Your backend didn't answer, so the app doesn't know whether "${unsure.name}" was added. Try again sends the same; it is never added twice.`}
            </Text>
            <HStack>
              <Button
                label="Try again"
                size="sm"
                loading={busy}
                onPress={() => void send(unsure)}
                testID="add-recurring-retry"
              />
            </HStack>
          </VStack>
        ) : (
          <Button
            label="Add"
            loading={busy}
            disabled={busy}
            onPress={save}
            fullWidth
            testID="add-recurring-save"
          />
        )}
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
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs },
  flex: { flex: 1 },
}));
