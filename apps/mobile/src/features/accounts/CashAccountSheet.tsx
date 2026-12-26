import type { CurrencyCode } from '@manaclaude/shared';
import { useRef, useState } from 'react';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { ChipSet, Form, FormGroup, SwitchRow } from '../../design/components/Form';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { BackendError, errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/status';
import { canSaveToBackend } from '../../data/backend/sync';
import { useSettings } from '../../data/settingsStore';
import { useFinanceSelector } from '../../data/store';
import { newRetryKey } from '../../data/backend/retryKey';
import { createCashAccount } from './actions';
import {
  CASH_NAME_MAX,
  checkCashAccount,
  currencyChoices,
  defaultCashFor,
  type CashAccountDraft,
} from './cashAccount';

const empty = (currency: CurrencyCode): CashAccountDraft => ({
  name: '',
  currency,
  balance: '',
  isDefault: true,
});

/** A new cash account on the Worker (POST /v1/accounts/cash). */
export function CashAccountSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const ready = isBackendReady(useBackendConfig());
  useBackendStatus();
  const accounts = useFinanceSelector((d) => d.accounts);
  const { primaryCurrency } = useSettings();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<CashAccountDraft>(() => empty(primaryCurrency));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  // Set at once on a tap, so a fast second tap cannot send twice.
  const sending = useRef(false);
  // One retry key per account being made, kept while the details stay the same: tapping Add
  // again after a lost answer then gets the same account back instead of a second one.
  const retry = useRef<{ body: string; key: string } | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setDraft(empty(primaryCurrency));
      setTried(false);
      setProblem(null);
      setMade(null);
    }
  }

  // The current-default check reads this backend's accounts, so its data must be on screen.
  const live = ready && canSaveToBackend();
  const check = checkCashAccount(draft, accounts);
  const existingDefault = defaultCashFor(accounts, draft.currency);
  const set = (patch: Partial<CashAccountDraft>) => setDraft({ ...draft, ...patch });

  const save = async () => {
    setTried(true);
    if (!check.body || !live || sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const sent = JSON.stringify(check.body);
      if (retry.current?.body !== sent) retry.current = { body: sent, key: newRetryKey() };
      const account = await createCashAccount({
        ...check.body,
        idempotencyKey: retry.current.key,
      });
      retry.current = null;
      haptic('confirm');
      setMade(account.name);
    } catch (e) {
      if (isSuperseded(e)) return;
      setProblem(
        e instanceof BackendError && (e.offline || e.status >= 500)
          ? `${errorText(e)} The account may have been made all the same. Tapping Add again with the same details is safe: it gets that account back instead of making a second one.`
          : errorText(e),
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Add a cash account"
      footer={
        !live ? null : made ? (
          <SheetActions>
            <Button label="Done" onPress={onClose} fullWidth testID="cash-account-done" />
          </SheetActions>
        ) : (
          <SheetActions
            note={
              <>
                <FieldsToFix show={tried && !check.body} />
                {problem ? (
                  <Text variant="caption" tone="danger" testID="cash-account-problem">
                    {problem}
                  </Text>
                ) : null}
              </>
            }
          >
            <Button
              label="Add"
              loading={busy}
              onPress={() => void save()}
              fullWidth
              testID="cash-account-save"
            />
          </SheetActions>
        )
      }
      testID="cash-account-sheet"
    >
      {!ready ? (
        <Text variant="body" tone="muted" testID="cash-account-no-backend">
          Cash accounts are kept by your backend. Enter its address and your API token in Settings,
          Backend.
        </Text>
      ) : !live ? (
        <Text variant="body" tone="muted" testID="cash-account-not-loaded">
          Your data from this backend has not loaded yet. Pull down on Accounts to load it, then try
          again.
        </Text>
      ) : made ? (
        <Text variant="body" testID="cash-account-made">
          {`"${made}" is ready. It is listed under Cash on the Accounts tab.`}
        </Text>
      ) : (
        <Form>
          <TextField
            label="Name"
            value={draft.name}
            onChangeText={(name) => set({ name })}
            placeholder="Wallet"
            maxLength={CASH_NAME_MAX + 20}
            error={tried || draft.name ? check.problems.name : undefined}
            testID="cash-account-name"
          />
          <FormGroup label="Currency">
            <ChipSet>
              {currencyChoices(accounts).map((c) => (
                <Chip
                  key={c}
                  label={c}
                  selected={draft.currency === c}
                  onPress={() => set({ currency: c })}
                  testID={`cash-account-currency-${c}`}
                />
              ))}
            </ChipSet>
          </FormGroup>
          <TextField
            label={`Cash on hand now (${draft.currency})`}
            value={draft.balance}
            onChangeText={(balance) => set({ balance })}
            keyboardType="decimal-pad"
            placeholder="0"
            error={tried ? check.problems.balance : undefined}
            testID="cash-account-balance"
          />
          {existingDefault ? (
            <Text variant="caption" tone="muted" testID="cash-account-has-default">
              {`Quick cash entries in ${draft.currency} go to "${existingDefault.name}". The backend has no way yet to move them to a new account, so this one is not offered for that.`}
            </Text>
          ) : (
            <SwitchRow
              title={`Use for quick cash entries in ${draft.currency}`}
              note="The quick cash button on Home, Transactions and Accounts adds cash here."
              value={draft.isDefault}
              onValueChange={(isDefault) => set({ isDefault })}
              testID="cash-account-default"
            />
          )}
        </Form>
      )}
    </BottomSheet>
  );
}
