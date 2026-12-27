import { useState } from 'react';
import { Button, IconButton } from '../../../design/components/Button';
import { TextField } from '../../../design/components/Controls';
import { FormGroup } from '../../../design/components/Form';
import { HStack, VStack } from '../../../design/components/Layout';
import { Private } from '../../../design/components/Private';
import { Text } from '../../../design/components/Text';
import { useLock } from '../../lock/lock';
import { lockPhone } from '../../lock/phone';
import { PinSheet } from '../../lock/PinSheet';
import { useNoPictures } from '../../lock/secrets';
import { usePasses } from '../passesStore';
import { PIN_LONGEST } from './cipher';

/** Why a PIN can't be kept here, if it can't. */
export type PinBlock = 'browser' | 'backend' | 'lock' | null;

/** A PIN goes in only on a phone with the lock on, and to a backend that knows what it is. */
export function usePinBlock(): PinBlock {
  const { on } = useLock();
  const { keepsPins } = usePasses();
  if (!lockPhone()) return 'browser';
  if (!keepsPins) return 'backend';
  return on ? null : 'lock';
}

/** The PIN in the form of a gift card: masked while it is typed, with an eye to check it. */
export function PinField({
  value,
  onChangeText,
  saved,
  gone,
  onGone,
  error,
  disabled,
}: {
  value: string;
  onChangeText: (pin: string) => void;
  /** The card has one already. */
  saved: boolean;
  /** It goes with the next save. */
  gone: boolean;
  onGone: (gone: boolean) => void;
  error?: string;
  disabled: boolean;
}) {
  const block = usePinBlock();
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  useNoPictures(open && value !== '');

  const remove = saved ? (
    <HStack gap="sm" align="center" wrap>
      <Text variant="caption" tone="muted" testID="pass-pin-saved">
        {gone ? 'The PIN goes when you save.' : 'This card has a PIN.'}
      </Text>
      <Button
        label={gone ? 'Keep it' : 'Remove PIN'}
        size="sm"
        variant="ghost"
        yours
        disabled={disabled}
        onPress={() => onGone(!gone)}
        testID="pass-pin-remove"
      />
    </HStack>
  ) : null;

  if (block)
    return (
      <FormGroup
        label="PIN (optional)"
        note={
          {
            browser: `Open this on your phone to ${saved ? 'change' : 'add'} the card's PIN. A browser has no lock.`,
            backend: "To keep the card's PIN here, your backend needs an update first.",
            lock: "To keep the card's PIN here, turn on the lock first. Without it, whoever picks up the phone could read it.",
          }[block]
        }
        noteTestID="pass-pin-blocked"
      >
        {block === 'lock' ? (
          <>
            <Button
              label="Turn on the lock"
              icon="lock"
              size="sm"
              variant="secondary"
              yours
              onPress={() => setChoosing(true)}
              testID="pass-pin-lock"
            />
            <PinSheet visible={choosing} onClose={() => setChoosing(false)} />
          </>
        ) : null}
        {remove}
      </FormGroup>
    );
  return (
    <Private>
      <VStack gap="xs">
        <TextField
          label="PIN (optional)"
          value={value}
          onChangeText={onChangeText}
          maxLength={PIN_LONGEST}
          placeholder={
            saved && !gone ? 'Saved. Type a new one to change it' : 'Under the strip on the card'
          }
          secureTextEntry={!open}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          importantForAutofill="no"
          error={error}
          editable={!disabled}
          secret
          trailing={
            <IconButton
              icon={open ? 'eye-off' : 'eye'}
              size="sm"
              onPress={() => setOpen(!open)}
              accessibilityLabel={open ? 'Hide the PIN' : 'Show what you typed'}
              testID="pass-pin-eye"
            />
          }
          testID="pass-pin"
        />
        {remove}
        <Text variant="caption" tone="muted">
          It is encrypted on this phone before it is saved. Your backend can&apos;t read it, and
          neither can the assistant or Claude.
        </Text>
      </VStack>
    </Private>
  );
}
