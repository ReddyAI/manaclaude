import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Card } from './Card';
import { Icon } from './Icon';
import { PressableRow } from './PressableRow';
import { Text } from './Text';

export interface SectionProps {
  /** Left out when the page's own title already says it. */
  title?: string;
  /** Muted text beside the title, such as a count. */
  note?: string;
  /** A line under the title. */
  caption?: string;
  /** Right side of the title row: a total, a badge. */
  trailing?: ReactNode;
  /** Word link on the right ("See all"). */
  action?: string;
  onAction?: () => void;
  actionTestID?: string;
  /** Makes the whole title row a button with a chevron, for a section that opens a screen. */
  onPressTitle?: () => void;
  /** Makes the title row fold the content away: true while it is open. */
  expanded?: boolean;
  onToggle?: () => void;
  /** Screen reader label and hint of a title row that is a button. */
  titleLabel?: string;
  titleHint?: string;
  /** Test id of the title, or of the whole row when that is a button. */
  titleTestID?: string;
  /** Pads the content. Rows bring their own padding, so lists leave it off. */
  padded?: boolean;
  /** Small print under the content: what a total leaves out, where something is set. */
  foot?: ReactNode;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * The one way to group content: a card whose first line is its title, with a
 * total or a link on the right. Every list and widget in the app uses it.
 */
export function Section({
  title,
  note,
  caption,
  trailing,
  action,
  onAction,
  actionTestID,
  onPressTitle,
  expanded,
  onToggle,
  titleLabel,
  titleHint,
  titleTestID,
  padded = false,
  foot,
  children,
  style,
  testID,
}: SectionProps) {
  const folded = expanded === false;
  const head = (
    <View style={styles.head(folded || (!children && !foot))}>
      <View style={styles.titles}>
        <View style={styles.titleLine}>
          <Text
            variant="headline"
            numberOfLines={1}
            // A title row that is a button already has a role of its own.
            accessibilityRole={onPressTitle || onToggle ? undefined : 'header'}
            testID={onPressTitle || onToggle ? undefined : titleTestID}
            style={styles.title}
          >
            {title}
          </Text>
          {note ? (
            <Text variant="label" tone="muted" numeric>
              {note}
            </Text>
          ) : null}
        </View>
        {caption ? (
          <Text variant="caption" tone="muted">
            {caption}
          </Text>
        ) : null}
      </View>
      {trailing}
      {action && onAction ? (
        <Text
          variant="label"
          tone="accent"
          onPress={onAction}
          accessibilityRole="button"
          testID={actionTestID}
        >
          {action}
        </Text>
      ) : null}
      {onPressTitle ? <Icon name="chevron-right" size="sm" tone="faint" /> : null}
      {onToggle ? (
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size="sm" tone="faint" />
      ) : null}
    </View>
  );
  const pressTitle = onPressTitle ?? onToggle;
  return (
    <Card padding="none" style={style} testID={testID}>
      {title === undefined ? null : pressTitle ? (
        <PressableRow
          onPress={pressTitle}
          pressHaptic={onToggle ? 'selection' : 'tap'}
          accessibilityLabel={titleLabel ?? title}
          accessibilityHint={titleHint}
          accessibilityState={onToggle ? { expanded: expanded ?? false } : undefined}
          testID={titleTestID}
        >
          {head}
        </PressableRow>
      ) : (
        head
      )}
      {children && !folded ? (
        <View style={styles.body(padded, title === undefined)}>{children}</View>
      ) : null}
      {foot && !folded ? (
        <View style={styles.foot}>
          {typeof foot === 'string' ? (
            <Text variant="caption" tone="muted">
              {foot}
            </Text>
          ) : (
            foot
          )}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create((theme) => ({
  // With nothing under it, the title row is even above and below.
  head: (alone: boolean) => ({
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.lg,
    paddingBottom: alone ? theme.space.lg : theme.space.sm,
  }),
  titles: { flex: 1, gap: theme.space.xxs },
  titleLine: { flexDirection: 'row', alignItems: 'baseline', gap: theme.space.sm },
  title: { flexShrink: 1 },
  foot: {
    gap: theme.space.xs,
    paddingHorizontal: theme.space.lg,
    paddingBottom: theme.space.lg,
  },
  body: (padded: boolean, first: boolean) => ({
    paddingTop: !first ? theme.space.none : padded ? theme.space.lg : theme.space.xs,
    paddingHorizontal: padded ? theme.space.lg : theme.space.none,
    paddingBottom: padded ? theme.space.lg : theme.space.xs,
  }),
}));
