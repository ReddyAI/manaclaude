import type { Security } from '@manaclaude/shared';
import { View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { StackedBar } from '../../design/components/charts/Charts';
import { Dot } from '../../design/components/Controls';
import { Text } from '../../design/components/Text';
import { ASSET_CLASS } from './assetClass';

/** What the investments are made of: one bar and its parts, biggest first. */
export function AllocationBar({
  parts,
  testID,
}: {
  /** `share` is 0 to 1. */
  parts: readonly { assetClass: Security['assetClass']; value: number; share: number }[];
  testID?: string;
}) {
  const { theme } = useUnistyles();
  const shown = parts.filter((p) => p.value > 0);
  if (shown.length === 0) return null;
  return (
    <View style={styles.wrap} testID={testID}>
      <StackedBar
        segments={shown.map((p) => ({
          key: p.assetClass,
          value: p.value,
          color: theme.colors.category[ASSET_CLASS[p.assetClass].color],
        }))}
        accessibilityLabel="Investments by kind"
      />
      <View style={styles.legend}>
        {shown.map((p) => (
          <View key={p.assetClass} style={styles.item}>
            <Dot color={theme.colors.category[ASSET_CLASS[p.assetClass].color]} />
            <Text variant="label" tone="muted">
              {ASSET_CLASS[p.assetClass].label}
            </Text>
            <Text variant="label" numeric>{`${Math.round(p.share * 100)}%`}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  wrap: { gap: theme.space.md },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: theme.space.sm,
    columnGap: theme.space.lg,
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: theme.space.xs },
}));
