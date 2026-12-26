import type { ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Icon, type IconName } from '../../design/components/Icon';
import { PressableScale } from '../../design/components/PressableScale';
import { Text } from '../../design/components/Text';

const DIGITS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
] as const;

/** The keys a PIN is typed on. The phone's own keyboard would learn it. */
export function PinPad({
  onDigit,
  onBack,
  onFinger,
  disabled = false,
}: {
  onDigit: (digit: string) => void;
  onBack: () => void;
  /** Asks for the finger again; without it there is no such key. */
  onFinger?: () => void;
  /** No digit counts right now. The finger still does. */
  disabled?: boolean;
}) {
  const digit = (d: string) => (
    <Key key={d} label={d} onPress={() => onDigit(d)} disabled={disabled} testID={`pin-${d}`}>
      <Text variant="amountLarge">{d}</Text>
    </Key>
  );
  const sign = (icon: IconName, label: string, onPress: () => void, testID: string) => (
    <Key label={label} onPress={onPress} plain testID={testID}>
      <Icon name={icon} size="lg" tone={icon === 'fingerprint' ? 'accent' : 'default'} />
    </Key>
  );
  return (
    <View style={styles.pad}>
      {DIGITS.map((row) => (
        <View key={row[0]} style={styles.row}>
          {row.map(digit)}
        </View>
      ))}
      <View style={styles.row}>
        {onFinger ? (
          sign('fingerprint', 'Use your fingerprint', onFinger, 'pin-finger')
        ) : (
          <View style={styles.key(true, false)} />
        )}
        {digit('0')}
        {sign('backspace', 'Delete the last digit', onBack, 'pin-back')}
      </View>
    </View>
  );
}

function Key({
  label,
  onPress,
  disabled = false,
  plain = false,
  testID,
  children,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** No round key behind it. */
  plain?: boolean;
  testID: string;
  children: ReactNode;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      pressHaptic="tap"
      accessibilityLabel={label}
      testID={testID}
    >
      <View style={styles.key(plain, disabled)}>{children}</View>
    </PressableScale>
  );
}

/** One dot for each digit, filled once it's typed. It never shows which. */
export function PinDots({ typed, of }: { typed: number; of: number }) {
  return (
    <View
      style={styles.dots}
      accessible
      accessibilityLabel={`${typed} of ${of} digits typed`}
      testID="pin-dots"
    >
      {Array.from({ length: of }, (_, i) => (
        <View key={i} style={styles.dot(i < typed)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  pad: { gap: theme.space.md, alignSelf: 'center' },
  row: { flexDirection: 'row', justifyContent: 'center', gap: theme.space.xl },
  key: (plain: boolean, disabled: boolean) => ({
    width: theme.size.pinKey,
    height: theme.size.pinKey,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: plain ? 'transparent' : theme.colors.fill,
    opacity: disabled ? 0.45 : 1,
  }),
  dots: { flexDirection: 'row', justifyContent: 'center', gap: theme.space.lg },
  dot: (full: boolean) => ({
    width: theme.size.pinDot,
    height: theme.size.pinDot,
    borderRadius: theme.radius.pill,
    borderWidth: theme.size.focusRing,
    borderColor: full ? theme.colors.accent : theme.colors.textFaint,
    backgroundColor: full ? theme.colors.accent : 'transparent',
  }),
}));
