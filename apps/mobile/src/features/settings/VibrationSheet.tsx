import { useState } from 'react';
import { pickVibration } from '../../data/vibration';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { SegmentedControl } from '../../design/components/Controls';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Text } from '../../design/components/Text';
import { haptic, vibrationAbilities, type HapticEvent } from '../../design/haptics';
import {
  canPlay,
  VIBRATION_STYLES,
  type VibrationChoice,
  type VibrationStrength,
  type VibrationStyle,
} from '../../design/vibrations';

const STYLES: Record<VibrationStyle, { name: string; about: string }> = {
  crisp: { name: 'Crisp', about: 'One short stroke of the motor for each tap' },
  full: { name: 'Full', about: 'A longer push, the one you feel most' },
  phone: { name: "Phone's own", about: "The clicks your phone's maker made" },
};

const STRENGTHS: { value: VibrationStrength; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' },
  { value: 'strong', label: 'Strong' },
];

const SAMPLES: { label: string; event: HapticEvent }[] = [
  { label: 'Button', event: 'tap' },
  { label: 'Choice', event: 'selection' },
  { label: 'Hold', event: 'longPress' },
  { label: 'Saved', event: 'confirm' },
  { label: "Didn't work", event: 'reject' },
];

export const vibrationSummary = ({ style, strength }: VibrationChoice): string =>
  `${STYLES[style].name}, ${strength}`;

/** Picks how Passbook vibrates on this phone, with a button to feel each kind. */
export function VibrationSheet({
  now,
  visible,
  onClose,
}: {
  now: VibrationChoice;
  visible: boolean;
  onClose: () => void;
}) {
  const [on, setOn] = useState(false);
  const can = vibrationAbilities();
  const pick = (next: Partial<VibrationChoice>) => {
    pickVibration({ ...now, ...next });
    // The new one, right away.
    haptic('tap');
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="How it vibrates"
      testID="vibration-sheet"
    >
      <VStack gap="lg">
        <VStack>
          {VIBRATION_STYLES.map((style) => {
            const there = can !== null && canPlay(style, can);
            return (
              <ListRow
                key={style}
                title={STYLES[style].name}
                subtitle={there ? STYLES[style].about : "This phone's motor has no such thing"}
                dimmed={!there}
                chosen={now.style === style}
                onPress={there ? () => pick({ style }) : undefined}
                testID={`vibration-${style}`}
              />
            );
          })}
        </VStack>
        <SegmentedControl
          accessibilityLabel="Strength"
          value={now.strength}
          onChange={(strength) => pick({ strength })}
          options={STRENGTHS}
        />
        <VStack gap="sm">
          <Text variant="label" tone="muted">
            Try it
          </Text>
          <HStack gap="sm" wrap>
            {SAMPLES.map(({ label, event }) => (
              <Button
                key={event}
                label={label}
                size="sm"
                variant="secondary"
                onPress={() => haptic(event)}
                testID={`vibration-try-${event}`}
              />
            ))}
            <Button
              label={on ? 'Switch off' : 'Switch on'}
              size="sm"
              variant="secondary"
              onPress={() => {
                haptic(on ? 'toggleOff' : 'toggleOn');
                setOn(!on);
              }}
              testID="vibration-try-switch"
            />
          </HStack>
        </VStack>
        <Text variant="caption" tone="muted">
          The strength of touch vibrations set in your phone&apos;s own settings counts on top of
          this one.
        </Text>
      </VStack>
    </BottomSheet>
  );
}
