import type { ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Icon } from './Icon';
import { PressableRow } from './PressableRow';
import { Text } from './Text';

export interface ListRowProps {
  title: string;
  subtitle?: string;
  /** Lines the subtitle may take. Two on a menu row (a chevron, no amount), otherwise one. */
  subtitleLines?: number;
  /** Icon, avatar or category badge on the left. */
  leading?: ReactNode;
  /** Amount or control on the right. */
  trailing?: ReactNode;
  /** Small text under the trailing element (date, account). */
  trailingCaption?: string;
  onPress?: () => void;
  onLongPress?: () => void;
  showChevron?: boolean;
  /** Greys out the icon and the title (services that need a key, archived items); the text under them stays readable. */
  dimmed?: boolean;
  /** Tints the row that is open beside the list. */
  selected?: boolean;
  /** Checks the row that is picked, in a list to pick one from. */
  chosen?: boolean;
  /** A lower row, for a long list of short names to pick from. */
  dense?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

/** Standard row: leading visual, title and subtitle, trailing amount. Height follows the look. */
export function ListRow({
  title,
  subtitle,
  leading,
  chosen = false,
  trailing = chosen ? <Icon name="check" size="sm" tone="accent" /> : undefined,
  trailingCaption,
  onPress,
  onLongPress,
  showChevron = false,
  subtitleLines = showChevron && !trailing && !trailingCaption ? 2 : 1,
  dimmed = false,
  selected = false,
  dense = false,
  accessibilityLabel,
  testID,
}: ListRowProps) {
  const content = (
    <View style={styles.row(selected, dense)} testID={testID}>
      {leading ? <View style={styles.leading(dimmed)}>{leading}</View> : null}
      <View style={styles.body}>
        <Text variant="bodyStrong" tone={dimmed ? 'muted' : 'default'} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" tone="muted" numberOfLines={subtitleLines}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing || trailingCaption ? (
        <View style={styles.trailing}>
          {trailing}
          {trailingCaption ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {trailingCaption}
            </Text>
          ) : null}
        </View>
      ) : null}
      {showChevron ? <Icon name="chevron-right" size="sm" tone="faint" /> : null}
    </View>
  );
  if (!onPress && !onLongPress) return content;
  return (
    <PressableRow
      onPress={onPress}
      onLongPress={onLongPress}
      pressHaptic="tap"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={selected || chosen ? { selected: true } : undefined}
      reach={{ id: testID }}
    >
      {content}
    </PressableRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: (selected: boolean, dense: boolean) => ({
    minHeight: dense ? theme.size.touchTarget : theme.size.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: dense ? theme.space.xs : theme.space.sm,
    backgroundColor: selected ? theme.colors.accentMuted : 'transparent',
  }),
  leading: (dimmed: boolean) => ({
    alignItems: 'center',
    justifyContent: 'center',
    opacity: dimmed ? 0.45 : 1,
  }),
  body: { flex: 1, gap: theme.space.xxs },
  trailing: { alignItems: 'flex-end', gap: theme.space.xxs, maxWidth: '50%' },
}));
