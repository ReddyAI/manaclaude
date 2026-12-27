import { useState } from 'react';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { Private } from '../../design/components/Private';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { PIN_MAX, PIN_MIN, setPin } from './lock';
import { PinDots, PinPad } from './PinPad';

/** Chooses a PIN: 4 to 6 digits, typed twice. */
export function PinSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [first, setFirst] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const again = (why: string | null) => {
    setFirst(null);
    setTyped('');
    setNote(why);
  };
  const close = () => {
    onClose();
    again(null);
  };
  const save = async (pin: string) => {
    setSaving(true);
    try {
      await setPin(pin);
      haptic('confirm');
      close();
    } catch {
      haptic('reject');
      again("The phone couldn't store it. Try once more.");
    } finally {
      setSaving(false);
    }
  };
  const type = (digit: string) => {
    if (saving || typed.length >= (first?.length ?? PIN_MAX)) return;
    const next = typed + digit;
    setTyped(next);
    setNote(null);
    if (first === null || next.length < first.length) return;
    if (next === first) void save(next);
    else {
      haptic('reject');
      again("Those two weren't the same. Choose it once more.");
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={first === null ? 'Choose a PIN' : 'Type it once more'}
      footer={
        first === null ? (
          <SheetActions>
            <Button
              label="Next"
              size="lg"
              fullWidth
              disabled={typed.length < PIN_MIN}
              onPress={() => {
                setFirst(typed);
                setTyped('');
              }}
              testID="pin-next"
            />
          </SheetActions>
        ) : null
      }
      testID="pin-sheet"
    >
      <Private>
        <VStack gap="xl" align="center">
          <VStack gap="md" align="center">
            <Text
              variant="caption"
              tone={note ? 'danger' : 'muted'}
              align="center"
              accessibilityLiveRegion="polite"
              testID="pin-note"
            >
              {note ??
                (saving
                  ? 'Keeping it'
                  : first === null
                    ? `${PIN_MIN} to ${PIN_MAX} digits, for when the finger doesn't read`
                    : 'The same digits again')}
            </Text>
            <PinDots typed={typed.length} of={first?.length ?? PIN_MAX} />
          </VStack>
          <PinPad onDigit={type} onBack={() => setTyped((t) => t.slice(0, -1))} />
        </VStack>
      </Private>
    </BottomSheet>
  );
}
