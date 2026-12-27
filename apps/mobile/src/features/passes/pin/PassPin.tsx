import type { Pass } from '@manaclaude/shared';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../../design/components/Button';
import { Card } from '../../../design/components/Card';
import { HStack, VStack } from '../../../design/components/Layout';
import { Private } from '../../../design/components/Private';
import { Text } from '../../../design/components/Text';
import { haptic } from '../../../design/haptics';
import { confirmOwner, getLock, useLock } from '../../lock/lock';
import { lockPhone } from '../../lock/phone';
import { PinSheet } from '../../lock/PinSheet';
import { copySecret, useNoPictures } from '../../lock/secrets';
import { MONO } from '../mono';
import { keyIdOf, openPin } from './cipher';
import { keyFor } from './pinKeys';
import { useRecoveryCode } from './useRecoveryCode';

/** How long a PIN shows, in ms. */
const SHOWS = 30_000;

/**
 * A gift card's PIN on its page: hidden until the finger or the app's own PIN
 * is given, each time. It goes away by itself after 30 seconds, when the page
 * is left and when the app is.
 */
export function PassPin({ pass }: { pass: Pass & { sealedPin: string } }) {
  const lock = useLock();
  const focused = useIsFocused();
  const [pin, setPin] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const recovery = useRecoveryCode();
  // Read when the lock has answered, which can be after the page was left.
  const here = useRef(true);
  useNoPictures(pin !== null);
  // The page was left, by a tap on something else or with another one over it.
  if (pin !== null && !focused) setPin(null);

  const hide = () => {
    setPin(null);
    setNote(null);
  };
  useEffect(() => {
    here.current = focused;
    return () => {
      here.current = false;
    };
  }, [focused]);
  useEffect(() => {
    if (pin === null) return undefined;
    const over = setTimeout(hide, SHOWS);
    const watch = AppState.addEventListener('change', (now) => {
      if (now !== 'active') hide();
    });
    return () => {
      clearTimeout(over);
      watch.remove();
    };
  }, [pin]);

  const show = async () => {
    setNote(null);
    // Without a lock the question below would say yes to anybody.
    if (!getLock().on || !(await confirmOwner('show')) || !here.current) return;
    try {
      const id = keyIdOf(pass.sealedPin);
      const key = (await keyFor(id)) ?? (await recovery.type([id]));
      if (!key) return;
      const read = await openPin(pass.sealedPin, pass.id, key);
      if (here.current) setPin(read);
    } catch {
      haptic('reject');
      setNote("The PIN can't be read on this phone. Take it off the card and type it again.");
    }
  };

  const onPhone = lockPhone() !== null;
  return (
    <Private>
      <Card>
        <VStack gap="sm">
          <HStack gap="md" justify="space-between" align="center" wrap>
            <VStack gap="none">
              <Text variant="caption" tone="muted">
                PIN
              </Text>
              <Text
                variant="headline"
                style={styles.pin}
                accessibilityLabel={pin === null ? 'The PIN is hidden' : undefined}
                testID="pass-pin-text"
              >
                {pin ?? '••••'}
              </Text>
            </VStack>
            {!onPhone ? null : pin !== null ? (
              <HStack gap="sm">
                <Button
                  label="Copy"
                  icon="copy"
                  size="sm"
                  variant="secondary"
                  onPress={() =>
                    void copySecret(pin).then((ok) =>
                      setNote(
                        ok
                          ? 'Copied. It leaves the clipboard after a minute.'
                          : "It couldn't be copied.",
                      ),
                    )
                  }
                  testID="pass-pin-copy"
                />
                <Button label="Hide" size="sm" onPress={hide} testID="pass-pin-hide" />
              </HStack>
            ) : lock.on ? (
              <Button
                label="Show"
                icon="eye"
                size="sm"
                variant="secondary"
                onPress={() => void show()}
                testID="pass-pin-show"
              />
            ) : (
              <Button
                label="Turn on the lock"
                icon="lock"
                size="sm"
                variant="secondary"
                onPress={() => setChoosing(true)}
                testID="pass-pin-lock"
              />
            )}
          </HStack>
          <Text variant="caption" tone="muted" testID="pass-pin-note">
            {note ??
              (!onPhone
                ? "Open this on your phone to see it. A browser has no lock, so it isn't shown here."
                : pin !== null
                  ? 'It hides again after 30 seconds.'
                  : lock.on
                    ? 'Asks for your finger or the PIN of Passbook, each time.'
                    : 'A PIN shows only while the lock is on.')}
          </Text>
        </VStack>
      </Card>
      {onPhone ? <PinSheet visible={choosing} onClose={() => setChoosing(false)} /> : null}
      {recovery.sheet}
    </Private>
  );
}

const styles = StyleSheet.create(() => ({ pin: { fontFamily: MONO } }));
