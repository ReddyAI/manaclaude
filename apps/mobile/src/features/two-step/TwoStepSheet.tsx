import { useMemo, useState } from 'react';
import type { Device, TwoStepSetup } from '@manaclaude/shared';
import { Platform, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { errorText, isSuperseded } from '../../data/backend/client';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { CodeImage } from '../../design/components/CodeImage';
import { VStack } from '../../design/components/Layout';
import { Private } from '../../design/components/Private';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { openOutside } from '../../navigation/outside';
import { copySecret, useNoPictures } from '../lock/secrets';
import { expectBack } from '../lock/trip';
import { MONO } from '../passes/mono';
import { encodeQr } from '../passes/qr';
import { BACKUP_CODES_TITLE, BackupCodes, BackupCodesActions } from './BackupCodes';
import { CodeField } from './CodeField';
import { newBackupCodes, signOutDevice, turnOff, turnOn } from './twoStepApi';

/** What the sheet is up for. */
export type TwoStepAsk =
  | { kind: 'setup'; setup: TwoStepSetup }
  | { kind: 'off' }
  | { kind: 'codes' }
  | { kind: 'signOut'; device: Device };

const TITLE = {
  setup: 'Set up your authenticator app',
  off: 'Turn off two-step sign-in',
  codes: 'Make new backup codes',
} as const;

/**
 * The steps that need a code: turning two-step sign-in on and off, and new
 * backup codes. Turning it on and new codes end with ten codes to keep. Signing
 * a device out needs none.
 */
export function TwoStepSheet({
  asked,
  onClose,
}: {
  asked: TwoStepAsk | null;
  onClose: () => void;
}) {
  // The sheet keeps its content while it slides away.
  const [last, setLast] = useState<TwoStepAsk | null>(asked);
  if (asked && asked !== last) setLast(asked);
  const shown = asked ?? last;
  if (!shown) return null;
  return (
    <Content
      key={shown.kind === 'setup' ? shown.setup.key : shown.kind}
      visible={asked !== null}
      ask={shown}
      onClose={onClose}
    />
  );
}

function Content({
  visible,
  ask,
  onClose,
}: {
  visible: boolean;
  ask: TwoStepAsk;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** New backup codes, once there are some. */
  const [codes, setCodes] = useState<string[] | null>(null);
  useNoPictures(visible && (ask.kind === 'setup' || codes !== null || typed !== ''));

  const close = () => {
    onClose();
    setTyped('');
    setBackup(false);
    setProblem(null);
    setCodes(null);
  };
  const run = async (work: () => Promise<string[] | void>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await work();
      haptic('confirm');
      setTyped('');
      if (made) setCodes(made);
      else close();
    } catch (e) {
      haptic('reject');
      if (isSuperseded(e)) close();
      else setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const go = () =>
    run(() => {
      const code = typed.trim();
      if (ask.kind === 'setup') return turnOn(code);
      return ask.kind === 'off' ? turnOff(code) : newBackupCodes(code);
    });

  if (ask.kind === 'signOut')
    return (
      <BottomSheet
        visible={visible}
        onClose={close}
        title={`Sign out ${ask.device.name}`}
        footer={
          <SheetActions
            note={
              problem ? (
                <Text variant="caption" tone="danger">
                  {problem}
                </Text>
              ) : null
            }
          >
            <Button
              label="Sign out"
              variant="danger"
              fullWidth
              yours
              loading={busy}
              onPress={() => void run(() => signOutDevice(ask.device.id))}
              testID="two-step-sign-out"
            />
          </SheetActions>
        }
        testID="two-step-sheet"
      >
        <Text variant="body">
          It then opens nothing until somebody types a new code on it. The copy of your data that is
          on it goes the next time Passbook opens there with a connection.
        </Text>
      </BottomSheet>
    );

  const field = (
    <CodeField
      value={typed}
      onChangeText={(code) => {
        setTyped(code);
        setProblem(null);
      }}
      backup={backup}
      onBackup={ask.kind === 'setup' ? undefined : setBackup}
      error={problem}
      disabled={busy}
      onSubmit={() => void go()}
    />
  );
  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={codes ? BACKUP_CODES_TITLE : TITLE[ask.kind]}
      footer={
        codes ? (
          <BackupCodesActions codes={codes} onDone={close} />
        ) : (
          <SheetActions>
            <Button
              label={{ setup: 'Turn it on', off: 'Turn it off', codes: 'Make new codes' }[ask.kind]}
              variant={ask.kind === 'off' ? 'danger' : undefined}
              fullWidth
              yours
              loading={busy}
              disabled={typed.trim() === ''}
              onPress={() => void go()}
              testID="two-step-go"
            />
          </SheetActions>
        )
      }
      testID="two-step-sheet"
    >
      <Private>
        {codes ? (
          <BackupCodes codes={codes} />
        ) : ask.kind === 'setup' ? (
          <NewKey setup={ask.setup}>{field}</NewKey>
        ) : (
          <VStack gap="lg">
            <Text variant="body">
              {ask.kind === 'off'
                ? "Whoever has your backend's address and API token then gets in without a code again, and so does every device you signed out if it still has them."
                : 'You get ten new ones, and the ones you have stop working.'}
            </Text>
            {field}
          </VStack>
        )}
      </Private>
    </BottomSheet>
  );
}

/** The new key, as a QR code, a way into the app on this phone, and text. */
function NewKey({ setup, children }: { setup: TwoStepSetup; children: React.ReactNode }) {
  const qr = useMemo(() => encodeQr(setup.uri), [setup.uri]);
  const [note, setNote] = useState<string | null>(null);
  const onPhone = Platform.OS !== 'web';
  const open = async () => {
    // Coming back from the authenticator app soon doesn't ask for the PIN.
    expectBack();
    if (!(await openOutside(setup.uri)))
      setNote('No authenticator app answered. Install one, or type the key into the one you have.');
  };
  return (
    <VStack gap="lg" align="stretch">
      <Text variant="body">
        {onPhone
          ? 'Add Passbook to your authenticator app, such as Google Authenticator or Microsoft Authenticator. Is it on another phone? Scan the square with that one.'
          : 'Scan the square with your authenticator app, such as Google Authenticator or Microsoft Authenticator.'}
      </Text>
      {onPhone ? (
        <Button
          label="Open my authenticator app"
          variant="secondary"
          icon="external-link"
          yours
          onPress={() => void open()}
          testID="two-step-open-app"
        />
      ) : null}
      {qr ? (
        <CodeImage
          kind="matrix"
          modules={qr.modules}
          accessibilityLabel="QR code with the key for your authenticator app"
          testID="two-step-qr"
        />
      ) : null}
      <VStack gap="xs" align="center">
        <Text variant="caption" tone="muted" align="center">
          Or type this key:
        </Text>
        <View accessible accessibilityLabel={setup.key} testID="two-step-key">
          <Text variant="body" align="center" style={styles.key}>
            {setup.key.match(/.{1,4}/g)!.join(' ')}
          </Text>
        </View>
        <Button
          label="Copy the key"
          size="sm"
          variant="ghost"
          icon="copy"
          yours
          onPress={() =>
            void copySecret(setup.key).then((ok) =>
              setNote(
                ok
                  ? 'Copied. It leaves the clipboard after a minute.'
                  : "It couldn't be copied. Type it instead.",
              ),
            )
          }
          testID="two-step-key-copy"
        />
        {note ? (
          <Text variant="caption" tone="muted" align="center" testID="two-step-key-note">
            {note}
          </Text>
        ) : null}
      </VStack>
      <Text variant="body">Then type the six digits it shows. Nothing changes before that.</Text>
      {children}
    </VStack>
  );
}

const styles = StyleSheet.create({ key: { fontFamily: MONO } });
