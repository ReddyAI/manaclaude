import type { ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { IconBadge } from '../../design/components/Decor';
import { PressableRow } from '../../design/components/PressableRow';
import { Text } from '../../design/components/Text';
import { goTo } from '../../navigation/navigate';
import type { Insight } from './insights';

/** What happened, one line about it, and a tap to the page that shows more. */
export function InsightRow({
  insight,
  button,
  dimmed = false,
}: {
  insight: Insight;
  /** Put it away, or bring it back. */
  button: ReactNode;
  dimmed?: boolean;
}) {
  return (
    <View style={styles.row}>
      <PressableRow
        onPress={() => goTo(insight.href)}
        pressHaptic="tap"
        accessibilityLabel={`${insight.title}. ${insight.body}`}
        style={styles.main}
        testID={`insight-${insight.id}`}
      >
        <IconBadge icon={insight.icon} color={insight.color} />
        <View style={styles.text}>
          <Text variant="bodyStrong" tone={dimmed ? 'muted' : 'default'} numberOfLines={2}>
            {insight.title}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={4}>
            {insight.body}
          </Text>
        </View>
      </PressableRow>
      <View style={styles.button}>{button}</View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: { flexDirection: 'row', alignItems: 'center' },
  main: {
    flex: 1,
    minHeight: theme.size.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingLeft: theme.space.lg,
    paddingRight: theme.space.sm,
    paddingVertical: theme.space.sm,
  },
  text: { flex: 1, gap: theme.space.xxs },
  button: { paddingRight: theme.space.md },
}));
