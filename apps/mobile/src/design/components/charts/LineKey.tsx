import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Text } from '../Text';

export type LineKind = 'solid' | 'dashed';

/** Says what a line in a chart is, with a bit of the line itself in front. */
export function LineKey({ line, label }: { line: LineKind; label: string }) {
  return (
    <View style={styles.key}>
      <View style={styles.sample}>
        {line === 'solid' ? (
          <View style={styles.dash('solid')} />
        ) : (
          [0, 1, 2].map((i) => <View key={i} style={styles.dash('dashed')} />)
        )}
      </View>
      <Text variant="caption" tone="muted" numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  key: { flexDirection: 'row', alignItems: 'center', gap: theme.space.xs, flexShrink: 1 },
  sample: { flexDirection: 'row', gap: theme.space.xxs, width: theme.space.lg },
  dash: (line: LineKind) => ({
    flex: 1,
    height: theme.size.focusRing,
    borderRadius: theme.radius.pill,
    backgroundColor: line === 'solid' ? theme.colors.netWorth : theme.colors.chartComparison,
  }),
  label: { flexShrink: 1 },
}));
