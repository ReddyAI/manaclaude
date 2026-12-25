import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native-unistyles';
import { Icon } from '../../design/components/Icon';
import { HStack } from '../../design/components/Layout';
import { PressableRow } from '../../design/components/PressableRow';
import { Text, type TextTone } from '../../design/components/Text';

/**
 * One fact on a detail sheet: what it is on the left, its value on the right.
 * Where it can be changed the whole row is a button with a chevron, and a
 * value that is still missing says what a tap adds.
 */
export function DetailRow({
  label,
  value,
  empty = '',
  tone = 'default',
  leading,
  onPress,
  action = 'Change',
  testID,
}: {
  label: string;
  value: string | null;
  /** Said in place of a missing value: "Add a note". */
  empty?: string;
  tone?: TextTone;
  /** Beside the value: a category's icon. */
  leading?: ReactNode;
  onPress?: () => void;
  /** What a tap does, for a screen reader. */
  action?: 'Change' | 'Open';
  testID?: string;
}) {
  const row = (
    <HStack gap="lg" style={styles.row} testID={onPress ? undefined : testID}>
      <Text variant="body" tone="muted">
        {label}
      </Text>
      <HStack gap="sm" justify="flex-end" style={styles.value}>
        {leading}
        <Text
          variant="body"
          tone={value ? tone : 'accent'}
          align="right"
          numberOfLines={4}
          style={styles.text}
        >
          {value ?? empty}
        </Text>
        {onPress ? <Icon name="chevron-right" size="sm" tone="faint" /> : null}
      </HStack>
    </HStack>
  );
  if (!onPress) return row;
  return (
    <PressableRow
      onPress={onPress}
      pressHaptic="tap"
      accessibilityLabel={value ? `${label}: ${value}. ${action}.` : `${label}. ${empty}.`}
      testID={testID}
    >
      {row}
    </PressableRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    minHeight: theme.size.touchTarget,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
  value: { flex: 1 },
  text: { flexShrink: 1 },
}));
