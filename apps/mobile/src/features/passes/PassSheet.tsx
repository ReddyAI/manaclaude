import { useRef, useState } from 'react';
import { PASS_CODE_KINDS, type Pass } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { AmountField, ChipSet, Form, FormGroup } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { useFinance } from '../../data/store';
import {
  checkPass,
  draftFromPass,
  KIND_LABEL,
  KINDS,
  LIMITS,
  newId,
  newPassDraft,
  type PassDraft,
} from './passEdit';
import { savePass } from './passesStore';
import { CodeScanner, canScanCodes } from './CodeScanner';
import { SHAPE_LABEL, type CodeShape } from './codeKinds';
import { fromScan } from './scanCode';

/** What most cards need. The others show once one of them is picked, scanned or asked for. */
const COMMON: readonly CodeShape[] = ['code128', 'qr', 'none'];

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
  const [allShapes, setAllShapes] = useState(false);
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
      setAllShapes(false);
    }
  }

  const check = checkPass(draft, pass);
  const show = (field: keyof typeof check.problems) => (tried ? check.problems[field] : undefined);
  const set = (patch: Partial<PassDraft>) => setDraft((d) => ({ ...d, ...patch }));
  // Typing a code or picking a kind by hand makes the note on a scan stale.
  const setCode = (patch: Partial<PassDraft>) => {
    setScanNote(null);
    set(patch);
  };
  const scanned = ({ type, data }: { type: string; data: string }) => {
    setScanning(false);
    const result = fromScan(type, data);
    if (!result) return;
    haptic('confirm');
    set({ code: result.code, shape: result.shape });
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
  const shapes = allShapes
    ? [...COMMON, ...PASS_CODE_KINDS]
    : COMMON.includes(draft.shape)
      ? COMMON
      : [draft.shape, ...COMMON];
  const footer = (
    <SheetActions
      note={
        <>
          <FieldsToFix show={tried && Object.values(check.problems).some(Boolean)} />
          {problem ? (
            <Text variant="body" tone="danger" testID="pass-problem">
              {`Not saved. ${problem}`}
            </Text>
          ) : null}
        </>
      }
    >
      <Button
        label={pass ? 'Save' : 'Add'}
        loading={busy}
        disabled={busy}
        onPress={() => void save()}
        fullWidth
        testID="pass-save"
      />
    </SheetActions>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={pass ? 'Change pass' : 'Add a gift card or pass'}
      footer={footer}
      testID="pass-sheet"
    >
      <Form>
        <FormGroup label="What it is">
          <ChipSet>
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
          </ChipSet>
        </FormGroup>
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
        <FormGroup
          label="How the code is shown"
          note={
            !allShapes
              ? null
              : canScanCodes()
                ? 'Scanning the card picks its kind for you. Most scanners read Barcode too.'
                : "Pick the kind that's on the card. Most scanners read Barcode too."
          }
        >
          <ChipSet>
            {shapes.map((shape) => (
              <Chip
                key={shape}
                label={SHAPE_LABEL[shape]}
                selected={draft.shape === shape}
                onPress={() => setCode({ shape })}
                testID={`pass-shape-${shape}`}
              />
            ))}
            {allShapes ? null : (
              <Chip
                label="Other kinds"
                onPress={() => setAllShapes(true)}
                accessibilityLabel="Other kinds of barcode"
                testID="pass-shapes-all"
              />
            )}
          </ChipSet>
        </FormGroup>
        <VStack gap="sm">
          <TextField
            label={draft.shape === 'none' ? 'Number (optional)' : 'Code'}
            value={draft.code}
            onChangeText={(code) => setCode({ code })}
            maxLength={LIMITS.code}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="The number under the barcode"
            error={show('code')}
            editable={!busy}
            secret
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
              yours
              disabled={busy}
              testID="pass-scan"
            />
          ) : null}
          {scanNote && !scanning ? (
            <Text variant="caption" tone="muted" testID="pass-scan-note">
              {scanNote}
            </Text>
          ) : null}
        </VStack>
        {gift ? (
          <AmountField
            label="Starting balance"
            value={draft.startingBalance}
            onChangeText={(startingBalance) => set({ startingBalance })}
            currency={draft.currency}
            onCurrency={(currency) => set({ currency })}
            currencyLabel="Gift card currency"
            error={show('startingBalance')}
            editable={!busy}
            testID="pass-balance"
          />
        ) : show('startingBalance') ? (
          <Text variant="caption" tone="danger" testID="pass-kind-problem">
            {show('startingBalance')}
          </Text>
        ) : null}
        <DateField
          label="Expires (optional)"
          value={draft.expiresOn}
          onChange={(expiresOn) => set({ expiresOn })}
          optional
          none="Never"
          error={show('expiresOn')}
          disabled={busy}
          testID="pass-expires"
        />
        <VStack gap="xs">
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
        </VStack>
      </Form>
    </BottomSheet>
  );
}
