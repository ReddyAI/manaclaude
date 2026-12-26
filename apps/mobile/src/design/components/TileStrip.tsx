import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { PressableRow, type PressableRowProps } from './PressableRow';
import { Sideways } from './Sideways';

/** Tiles to flick through sideways, inside a section: the short form a list takes on a phone. */
export function TileStrip({ children }: { children: ReactNode }) {
  return (
    <Sideways>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.strip}
      >
        {children}
      </ScrollView>
    </Sideways>
  );
}

export function Tile(
  props: Pick<PressableRowProps, 'onPress' | 'accessibilityLabel' | 'testID' | 'children'>,
) {
  return <PressableRow {...props} pressHaptic="tap" style={styles.tile} />;
}

const styles = StyleSheet.create((theme) => ({
  strip: { gap: theme.space.sm, paddingHorizontal: theme.space.lg, paddingBottom: theme.space.md },
  tile: {
    width: theme.size.touchTarget * 3,
    gap: theme.space.xs,
    padding: theme.space.md,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    // Letters in a tinted circle stay readable on it in every look; on `fill` they don't.
    backgroundColor: theme.colors.surfaceSunken,
  },
}));
