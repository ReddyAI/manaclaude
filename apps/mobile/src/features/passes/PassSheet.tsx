import { useRef, useState } from 'react';
import { View } from 'react-native';
import type { Pass } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { useFinance } from '../../data/store';
import {
  checkPass,
  draftFromPass,
  FORMAT_LABEL,
  KIND_LABEL,
  KINDS,
  LIMITS,
  newId,
  newPassDraft,
  type PassDraft,
} from './passEdit';
import { savePass } from './passesStore';
import { CodeScanner, canScanCodes } from './CodeScanner';
import { fromScan } from './scanCode';

/**
 * Adding a gift card or pass, or changing one. Saving sends the whole pass
 * to PUT /v1/passes/:id under an id made once per new pass, so saving again
 * after a lost answer never makes a second one. The list shows the change at
 * once; if the Worker refuses it, it is put back and the reason shows here.
 */
export function PassSheet({
  pass,
  visible,
  onClose,
}: {
  /** null for a new pass. */
  pass: Pass | null;
  visible: boolean;
  onClose: () => void;
}) {
  const data = useFinance();
  const config = useBackendConfig();
  const fallbackCurrency = data.settings.displayCurrencyMode === 'INR' ? 'INR' : 'USD';
  const [shownKey, setShownKey] = useState('');
  const [id, setId] = useState('');
  const [draft, setDraft] = useState<PassDraft>(() => newPassDraft('USD'));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  // Set at the moment of a tap, so a fast second tap cannot send twice.
  const sending = useRef(false);

  // A new opening, another pass or another backend starts from a fresh form.
  const key = visible ? `${pass?.id ?? 'new'}|${config.scope}` : '';
  if (key !== shownKey) {
    setShownKey(key);
    if (key) {
      setId(pass?.id ?? newId('pass'));
      setDraft(pass ? draftFromPass(pass, fallbackCurrency) : newPassDraft(fallbackCurrency));
      setTried(false);
      setBusy(false);
      setProblem(null);
      setScanning(false);
      setScanNote(null);
    }
  }

  const check = checkPass(draft, pass);
  const show = (field: keyof typeof check.problems) => (tried ? check.problems[field] : undefined);
  const set = (patch: Partial<PassDraft>) => setDraft((d) => ({ ...d, ...patch }));
  // Typing a code or picking a format by hand makes the note on a scan stale.
  const setCode = (patch: Partial<PassDraft>) => {
    setScanNote(null);
    set(patch);
  };
  const scanned = ({ type, data }: { type: string; data: string }) => {
    setScanning(false);
    const result = fromScan(type, data);
    if (!result) return;
    haptic('confirm');
    set({ code: result.code, codeFormat: result.codeFormat });
    setScanNote(result.note);
  };

  const save = async () => {
    setTried(true);
    if (!check.body || sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await savePass(id, check.body);
      haptic('confirm');
      onClose();
    } catch (e) {
      if (isSuperseded(e)) return;
      haptic('reject');
      setProblem(errorText(e));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const gift = draft.kind === 'gift_card';
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={pass ? 'Change pass' : 'Add a gift card or pass'}
      scrollable
      testID="pass-sheet"
    >
      <VStack gap="md">
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            What it is
          </Text>
          <View style={styles.chips}>
            {KINDS.map((k) => (
              <Chip
                key={k}
                label={KIND_LABEL[k]}
                selected={draft.kind === k}
                onPress={() => set({ kind: k })}
                accessibilityLabel={KIND_LABEL[k]}
                testID={`pass-kind-${k}`}
              />
            ))}
          </View>
        </VStack>
        <TextField
          label="Name"
          value={draft.name}
          onChangeText={(name) => set({ name })}
          maxLength={LIMITS.name}
          placeholder={gift ? 'Bookshop gift card' : 'Gym membership'}
          error={show('name')}
          editable={!busy}
          testID="pass-name"
        />
        <TextField
          label="Shop or company (optional)"
          value={draft.merchant}
          onChangeText={(merchant) => set({ merchant })}
          maxLength={LIMITS.merchant}
          error={show('merchant')}
          editable={!busy}
          testID="pass-merchant"
        />
        <VStack gap="xs">
          <Text variant="label" tone="muted">
            How the code is shown
          </Text>
          <SegmentedControl
            accessibilityLabel="How the code is shown"
            value={draft.codeFormat}
            onChange={(codeFormat) => setCode({ codeFormat })}
            options={(['code128', 'qr', 'none'] as const).map((f) => ({
              value: f,
              label: FORMAT_LABEL[f],
            }))}
          />
        </VStack>
        <TextField
          label={draft.codeFormat === 'none' ? 'Number (optional)' : 'Code'}
          value={draft.code}
          onChangeText={(code) => setCode({ code })}
          maxLength={LIMITS.code}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="The number under the barcode"
          error={show('code')}
          editable={!busy}
          testID="pass-code"
        />
        {scanning ? (
          <CodeScanner onScanned={scanned} onCancel={() => setScanning(false)} />
        ) : canScanCodes() ? (
          <Button
            label="Scan code"
            variant="secondary"
            icon="camera"
            onPress={() => setScanning(true)}
            disabled={busy}
            testID="pass-scan"
          />
        ) : null}
        {scanNote && !scanning ? (
          <Text variant="caption" tone="muted" testID="pass-scan-note">
            {scanNote}
          </Text>
        ) : null}
        {gift ? (
          <HStack gap="sm" align="flex-start">
            <VStack flex={1}>
              <TextField
                label={`Starting balance (${draft.currency})`}
                value={draft.startingBalance}
                onChangeText={(startingBalance) => set({ startingBalance })}
                keyboardType="decimal-pad"
                error={show('startingBalance')}
                editable={!busy}
                testID="pass-balance"
              />
            </VStack>
            <VStack gap="xs">
              <Text variant="label" tone="muted">
                Currency
              </Text>
              <SegmentedControl
                accessibilityLabel="Gift card currency"
                value={draft.currency}
                onChange={(currency) => set({ currency })}
                options={[
                  { value: 'USD', label: 'USD' },
                  { value: 'INR', label: 'INR' },
                ]}
              />
            </VStack>
          </HStack>
        ) : show('startingBalance') ? (
          <Text variant="caption" tone="danger" testID="pass-kind-problem">
            {show('startingBalance')}
          </Text>
        ) : null}
        <TextField
          label="Expires (YYYY-MM-DD, optional)"
          value={draft.expiresOn}
          onChangeText={(expiresOn) => set({ expiresOn })}
          autoCapitalize="none"
          placeholder="2027-12-31"
          error={show('expiresOn')}
          editable={!busy}
          testID="pass-expires"
        />
        <TextField
          label="Notes (optional)"
          value={draft.notes}
          onChangeText={(notes) => set({ notes })}
          maxLength={LIMITS.notes}
          multiline
          error={show('notes')}
          editable={!busy}
          testID="pass-notes"
        />
        <Text variant="caption" tone="muted">
          {"Keep a card's PIN or security code off this app: with it, anyone can spend the card."}
        </Text>
        {problem ? (
          <Text variant="body" tone="danger" testID="pass-problem">
            {`Not saved. ${problem}`}
          </Text>
        ) : null}
        <Button
          label={pass ? 'Save changes' : 'Add'}
          loading={busy}
          disabled={busy}
          onPress={() => void save()}
          fullWidth
          testID="pass-save"
        />
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs },
}));
