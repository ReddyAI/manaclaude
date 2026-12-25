import type { ColorSlot } from '@manaclaude/shared';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { ProgressBar } from './Controls';
import { IconBadge } from './Decor';
import { Icon, type IconName } from './Icon';
import { PressableRow } from './PressableRow';
import { Text } from './Text';

/**
 * One part of a total: its name and amount on one line, a bar for how big a
 * part it is, and a note under the bar. Used wherever a total is broken down.
 */
export function ShareRow({
  icon,
  leading,
  color,
  name,
  amount,
  share,
  note,
  onPress,
  accessibilityLabel,
  testID,
}: {
  icon: IconName;
  /** In place of the icon: an account's initials. */
  leading?: ReactNode;
  color: ColorSlot;
  name: string;
  amount: ReactNode;
  /** 0 to 1, or null when a share makes no sense (a total of zero, a refund). */
  share: number | null;
  note?: string;
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const { theme } = useUnistyles();
  const row = (
    <View style={styles.row} testID={testID}>
      {leading ?? <IconBadge icon={icon} color={color} />}
      <View style={styles.body}>
        <View style={styles.line}>
          <Text variant="bodyStrong" numberOfLines={1} style={styles.name}>
            {name}
          </Text>
          {amount}
        </View>
        {share === null ? null : (
          <ProgressBar
            value={Math.max(0, Math.min(1, share))}
            color={theme.colors.category[color]}
            accessibilityLabel={`${name}, share of the total`}
          />
        )}
        {note ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {note}
          </Text>
        ) : null}
      </View>
      {onPress ? <Icon name="chevron-right" size="sm" tone="faint" /> : null}
    </View>
  );
  if (!onPress) return row;
  return (
    <PressableRow
      onPress={onPress}
      pressHaptic="tap"
      accessibilityLabel={accessibilityLabel ?? name}
    >
      {row}
    </PressableRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    minHeight: theme.size.rowHeight,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
  body: { flex: 1, minWidth: 0, gap: theme.space.xs },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: theme.space.sm },
  name: { flex: 1 },
}));
