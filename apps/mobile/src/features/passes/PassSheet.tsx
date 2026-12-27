import { useEffect, useRef, useState } from 'react';
import { PASS_CODE_KINDS, type Pass } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Chip, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { AmountField, ChipSet, Form, FormGroup } from '../../design/components/Form';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Private } from '../../design/components/Private';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { useSettings } from '../../data/settingsStore';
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
import { getPassesState, savePass } from './passesStore';
import { CodeScanner, canScanCodes } from './CodeScanner';
import { SHAPE_LABEL, type CodeShape } from './codeKinds';
import { pickCodePicture, readCodePicture } from './codePicture';
import { keyIdOf, sealPin, type PinKey } from './pin/cipher';
import { PinField, usePinBlock } from './pin/PinField';
import { currentKey } from './pin/pinKeys';
import { useRecoveryCode } from './pin/useRecoveryCode';
import { fromScan, type ScannedCode } from './scanCode';

/** What most cards need. The others show once one of them is picked, scanned or asked for. */
const COMMON: readonly CodeShape[] = ['code128', 'qr', 'none'];

const NO_CODE = 'No code found. Crop the picture so the code fills most of it, or type the number.';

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
  const config = useBackendConfig();
  const { primaryCurrency } = useSettings();
  const [shownKey, setShownKey] = useState('');
  const [id, setId] = useState('');
  const [draft, setDraft] = useState<PassDraft>(() => newPassDraft('USD'));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [pictureProblem, setPictureProblem] = useState<string | null>(null);
  const [readingPicture, setReadingPicture] = useState(false);
  /** The codes of a picture that has more than one. */
  const [found, setFound] = useState<ScannedCode[]>([]);
  const [allShapes, setAllShapes] = useState(false);
  const recovery = useRecoveryCode();
  const pinBlock = usePinBlock();
  // Set at the moment of a tap, so a fast second tap cannot send twice.
  const sending = useRef(false);
  /** Which opening of the sheet this is, for a picture that is read when it was closed. */
  const openings = useRef(0);

  // A new opening, another pass or another backend starts from a fresh form.
  const key = visible ? `${pass?.id ?? 'new'}|${config.scope}` : '';
  if (key !== shownKey) {
    setShownKey(key);
    if (key) {
      setId(pass?.id ?? newId('pass'));
      setDraft(pass ? draftFromPass(pass, primaryCurrency) : newPassDraft(primaryCurrency));
      setTried(false);
      setBusy(false);
      setProblem(null);
      setScanning(false);
      setScanNote(null);
      setPictureProblem(null);
      setReadingPicture(false);
      setFound([]);
      setAllShapes(false);
    }
  }

  useEffect(() => {
    openings.current += 1;
  }, [key]);

  const gift = draft.kind === 'gift_card';
  const check = checkPass(draft, pass);
  const show = (field: keyof typeof check.problems) => (tried ? check.problems[field] : undefined);
  const set = (patch: Partial<PassDraft>) => setDraft((d) => ({ ...d, ...patch }));
  // Typing a code or picking a kind by hand makes the note on a scan stale.
  const setCode = (patch: Partial<PassDraft>) => {
    setScanNote(null);
    setPictureProblem(null);
    setFound([]);
    set(patch);
  };
  const scanned = ({ type, data }: { type: string; data: string }) => {
    setScanning(false);
    const result = fromScan(type, data);
    if (result) take(result);
  };
  const take = ({ code, shape, note }: ScannedCode) => {
    haptic('confirm');
    setCode({ code, shape });
    setScanNote(note);
  };
  const fromPicture = async () => {
    const opening = openings.current;
    let uri: string | null = null;
    let codes: ScannedCode[] = [];
    let trouble = NO_CODE;
    try {
      uri = await pickCodePicture();
      if (!uri) return;
      setReadingPicture(true);
      codes = await readCodePicture(uri);
    } catch {
      trouble = "The picture couldn't be read. Try another one, or type the number.";
    }
    // Closed meanwhile, or another pass was opened.
    if (openings.current !== opening) return;
    setReadingPicture(false);
    setScanNote(null);
    setPictureProblem(null);
    setFound(codes.length > 1 ? codes : []);
    if (codes.length === 1) take(codes[0]!);
    else if (codes.length === 0) {
      haptic('reject');
      setPictureProblem(trouble);
    }
  };

  /** The key for a new PIN. The first one comes with a recovery code; null when that was closed. */
  const pinKey = async (): Promise<PinKey | null> => {
    const key = await currentKey();
    if (key) return key;
    const sealed = (getPassesState().passes ?? []).flatMap((p) => p.sealedPin ?? []);
    return sealed.length > 0
      ? recovery.type(sealed.map(keyIdOf), { canStartOver: true })
      : recovery.make();
  };

  const save = async () => {
    setTried(true);
    if (!check.body || sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const pin = gift && !pinBlock ? draft.pin.trim() : '';
      const key = pin ? await pinKey() : null;
      if (pin && !key) return;
      await savePass(id, {
        ...check.body,
        ...(key && { sealedPin: await sealPin(pin, id, key) }),
      });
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
          ) : (
            <HStack gap="sm" wrap>
              {canScanCodes() ? (
                <Button
                  label="Scan code"
                  variant="secondary"
                  icon="camera"
                  onPress={() => {
                    setPictureProblem(null);
                    setFound([]);
                    setScanning(true);
                  }}
                  yours
                  disabled={busy || readingPicture}
                  testID="pass-scan"
                />
              ) : null}
              <Button
                label="Use a screenshot"
                variant="secondary"
                icon="image"
                onPress={() => void fromPicture()}
                yours
                loading={readingPicture}
                disabled={busy}
                testID="pass-picture"
              />
            </HStack>
          )}
          {found.length > 0 && !scanning ? (
            <FormGroup label="Which code is it?" note="The picture has more than one.">
              <Private>
                <Card tone="sunken" padding="none" testID="pass-found">
                  {found.map((f, i) => (
                    <ListRow
                      key={`${f.shape}|${f.code}`}
                      title={f.code}
                      subtitle={SHAPE_LABEL[f.shape]}
                      onPress={() => take(f)}
                      testID={`pass-found-${i}`}
                    />
                  ))}
                </Card>
              </Private>
            </FormGroup>
          ) : null}
          {pictureProblem ? (
            <Text variant="caption" tone="danger" testID="pass-picture-problem">
              {pictureProblem}
            </Text>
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
        {gift ? (
          <PinField
            value={draft.pin}
            onChangeText={(pin) => set({ pin, pinGone: false })}
            saved={!!pass?.sealedPin}
            gone={draft.pinGone}
            onGone={(pinGone) => set({ pinGone, pin: '' })}
            error={show('pin')}
            disabled={busy}
          />
        ) : show('pin') ? (
          <Text variant="caption" tone="danger" testID="pass-kind-problem">
            {show('pin')}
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
      </Form>
      {recovery.sheet}
    </BottomSheet>
  );
}
