import type { ColorSlot } from '@manaclaude/shared';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { haptic } from '../../haptics';
import { Press } from '../Press';
import { Text } from '../Text';
import { squarify } from './squarify';

export interface TreemapItem {
  key: string;
  label: string;
  value: number;
  /** The amount in words, under the label. */
  amount: string;
  color: ColorSlot;
  onPress?: () => void;
}

/** Letters of a name that must fit for it to be worth showing. */
const SHORTEST = 7;

/**
 * What a total is made of, as blocks: the bigger the part, the bigger its
 * block. Items run from big to small. A block too small for its words is left
 * plain, so the same parts are listed near it.
 */
export function Treemap({
  items,
  accessibilityLabel,
  testID,
}: {
  items: readonly TreemapItem[];
  accessibilityLabel: string;
  testID?: string;
}) {
  const { theme } = useUnistyles();
  const [width, setWidth] = useState(0);
  const height = theme.size.chartHeight;
  const gap = theme.space.xxs;
  const tiles = useMemo(
    () =>
      squarify(
        items.map((i) => i.value),
        // The last gap on each side falls outside, so the blocks end flush with the card.
        width + gap,
        height + gap,
      ),
    [items, width, height, gap],
  );
  const line = theme.type.caption.lineHeight;
  const room = theme.space.sm * 2;
  /** About how wide a letter is, to leave out words that would be cut to nothing. */
  const letter = theme.type.caption.fontSize * 0.58;
  return (
    <View
      style={styles.box(height)}
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {width > 0
        ? tiles.map((t) => {
            const item = items[t.index]!;
            const w = t.width - gap;
            const h = t.height - gap;
            const letters = Math.floor((w - room) / letter);
            const named = letters >= Math.min(item.label.length, SHORTEST) && h >= line + room;
            const priced = named && letters >= item.amount.length && h >= line * 2 + room;
            return (
              <Press
                key={item.key}
                onPress={
                  item.onPress &&
                  (() => {
                    haptic('tap');
                    item.onPress?.();
                  })
                }
                disabled={!item.onPress}
                accessibilityRole="button"
                accessibilityLabel={`${item.label}, ${item.amount}`}
                style={styles.tile(t.x, t.y, w, h, item.color)}
                testID={testID ? `${testID}-${item.key}` : undefined}
              >
                {named ? (
                  <Text variant="caption" numberOfLines={1}>
                    {item.label}
                  </Text>
                ) : null}
                {priced ? (
                  <Text variant="caption" tone="muted" numeric numberOfLines={1}>
                    {item.amount}
                  </Text>
                ) : null}
              </Press>
            );
          })
        : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  box: (height: number) => ({ height, width: '100%' }),
  tile: (x: number, y: number, width: number, height: number, color: ColorSlot) => ({
    position: 'absolute',
    left: x,
    top: y,
    width: Math.max(0, width),
    height: Math.max(0, height),
    overflow: 'hidden',
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.categoryMuted[color],
    paddingHorizontal: theme.space.sm,
    paddingVertical: theme.space.sm,
  }),
}));
