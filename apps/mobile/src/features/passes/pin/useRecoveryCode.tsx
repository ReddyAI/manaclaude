import { useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { Button } from '../../../design/components/Button';
import { TextField } from '../../../design/components/Controls';
import { VStack } from '../../../design/components/Layout';
import { Private } from '../../../design/components/Private';
import { SheetActions } from '../../../design/components/SheetActions';
import { Text } from '../../../design/components/Text';
import { haptic } from '../../../design/haptics';
import { copySecret, useNoPictures } from '../../lock/secrets';
import { MONO } from '../mono';
import { keyFrom, newCode, type PinKey } from './cipher';
import { keepKey } from './pinKeys';
import { CODE_BYTES, codeGroups, readCode, writeCode } from './recoveryCode';

const STORAGE_TROUBLE = "The phone couldn't store it. Try once more.";

/** What the sheet is up for. `ids` are the keys that would do. */
type Asked =
  | { kind: 'new'; code: string; key: PinKey }
  | { kind: 'type'; ids: readonly string[]; canStartOver: boolean };

export interface RecoveryCode {
  /** Shows a new code, once. Gives its key when it was written down, null when the sheet was closed. */
  make: () => Promise<PinKey | null>;
  /**
   * Asks for the code that made one of these keys. `canStartOver` offers a new
   * code to somebody who lost it, which leaves the PINs from before unreadable.
   */
  type: (ids: readonly string[], options?: { canStartOver?: boolean }) => Promise<PinKey | null>;
  sheet: ReactNode;
}

/** The recovery code of the gift card PINs: shown when it is made, and typed on another phone. */
export function useRecoveryCode(): RecoveryCode {
  const [asked, setAsked] = useState<Asked | null>(null);
  // The sheet keeps its content while it slides away.
  const [last, setLast] = useState<Asked | null>(null);
  const answer = useRef<((key: PinKey | null) => void) | null>(null);

  const ask = (next: Asked) => {
    answer.current?.(null);
    setAsked(next);
    setLast(next);
    return new Promise<PinKey | null>((resolve) => {
      answer.current = resolve;
    });
  };
  const settle = (key: PinKey | null) => {
    setAsked(null);
    answer.current?.(key);
    answer.current = null;
  };
  const fresh = async (): Promise<Asked> => {
    const bytes = newCode(CODE_BYTES);
    return { kind: 'new', code: writeCode(bytes), key: await keyFrom(bytes) };
  };
  const startOver = async () => {
    const next = await fresh();
    setAsked(next);
    setLast(next);
  };

  const shown = asked ?? last;
  return {
    make: async () => ask(await fresh()),
    type: (ids, { canStartOver = false } = {}) => ask({ kind: 'type', ids, canStartOver }),
    sheet:
      shown?.kind === 'new' ? (
        <NewCode
          key={shown.code}
          visible={asked !== null}
          code={shown.code}
          onKept={async () => {
            await keepKey(shown.key, { fresh: true });
            settle(shown.key);
          }}
          onClose={() => settle(null)}
        />
      ) : shown ? (
        <TypeCode
          visible={asked !== null}
          ids={shown.ids}
          onKey={async (key) => {
            await keepKey(key, { fresh: false });
            settle(key);
          }}
          onStartOver={shown.canStartOver ? startOver : undefined}
          onClose={() => settle(null)}
        />
      ) : null,
  };
}

function NewCode({
  visible,
  code,
  onKept,
  onClose,
}: {
  visible: boolean;
  code: string;
  onKept: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useNoPictures(visible);
  const kept = async () => {
    setBusy(true);
    try {
      await onKept();
      haptic('confirm');
    } catch {
      haptic('reject');
      setNote(STORAGE_TROUBLE);
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Write down this recovery code"
      footer={
        <SheetActions
          note={
            note ? (
              <Text variant="caption" tone="muted" testID="recovery-note">
                {note}
              </Text>
            ) : null
          }
          aside={
            <Button
              label="Copy"
              variant="secondary"
              icon="copy"
              yours
              onPress={() =>
                void copySecret(code).then((ok) =>
                  setNote(
                    ok
                      ? 'Copied. It leaves the clipboard after a minute.'
                      : "It couldn't be copied. Write it down instead.",
                  ),
                )
              }
              testID="recovery-copy"
            />
          }
        >
          <Button
            label="I wrote it down"
            fullWidth
            yours
            loading={busy}
            onPress={() => void kept()}
            testID="recovery-kept"
          />
        </SheetActions>
      }
      testID="recovery-new"
    >
      <Private>
        <VStack gap="lg">
          <Text variant="body">
            {
              'Your gift card PINs are locked with a key that stays on this phone. If you lose the phone, only this code opens them again. Without the phone and without the code, the PINs are gone for good.'
            }
          </Text>
          <View style={styles.groups} accessible accessibilityLabel={code} testID="recovery-code">
            {codeGroups(code).map((group, i) => (
              <Text key={i} variant="headline" style={styles.group}>
                {group}
              </Text>
            ))}
          </View>
          <Text variant="caption" tone="muted">
            {
              "You see it only this once. Paper or a password manager is a good place, not a photo. Your backend never gets it, and Passbook can't show it again."
            }
          </Text>
        </VStack>
      </Private>
    </BottomSheet>
  );
}

function TypeCode({
  visible,
  ids,
  onKey,
  onStartOver,
  onClose,
}: {
  visible: boolean;
  ids: readonly string[];
  onKey: (key: PinKey) => Promise<void>;
  onStartOver?: () => Promise<void>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  useNoPictures(visible && typed !== '');
  const close = () => {
    onClose();
    setTyped('');
    setProblem(null);
    setLost(false);
  };
  const check = async () => {
    const code = readCode(typed);
    const refuse = (why: string) => {
      haptic('reject');
      setProblem(why);
    };
    if (!code) return refuse('A code has 28 letters, and no I or O in it.');
    setBusy(true);
    try {
      const key = await keyFrom(code);
      if (!ids.includes(key.id))
        return refuse("That isn't the code for this PIN. Check each letter.");
      await onKey(key);
      haptic('confirm');
      setTyped('');
      setProblem(null);
    } catch {
      refuse(STORAGE_TROUBLE);
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title="Type your recovery code"
      footer={
        <SheetActions
          aside={
            onStartOver && !lost ? (
              <Button
                label="I lost it"
                variant="ghost"
                onPress={() => setLost(true)}
                testID="recovery-lost"
              />
            ) : null
          }
        >
          {lost ? (
            <Button
              label="Make a new code"
              fullWidth
              yours
              onPress={() => void onStartOver?.()}
              testID="recovery-start-over"
            />
          ) : (
            <Button
              label="Open the PINs"
              fullWidth
              loading={busy}
              disabled={typed.trim() === ''}
              onPress={() => void check()}
              testID="recovery-check"
            />
          )}
        </SheetActions>
      }
      testID="recovery-type"
    >
      <Private>
        <VStack gap="lg">
          <Text variant="body">
            {lost
              ? "With a new code you can keep PINs again. Those saved before can't be read any more, unless the old code turns up. Take them off their cards and type them again from the cards themselves."
              : 'Your gift card PINs were saved on another phone, or before the data of the app was cleared. The code you wrote down then opens them here. You type it once.'}
          </Text>
          {lost ? null : (
            <TextField
              label="Recovery code"
              value={typed}
              onChangeText={(text) => {
                setTyped(text);
                setProblem(null);
              }}
              placeholder="28 letters"
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              error={problem ?? undefined}
              editable={!busy}
              secret
              testID="recovery-typed"
            />
          )}
        </VStack>
      </Private>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  groups: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: theme.space.lg,
    rowGap: theme.space.sm,
    padding: theme.space.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.fill,
  },
  group: { fontFamily: MONO },
}));
