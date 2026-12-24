import type { ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { breakpoints } from '../themes';

/** True where there is a sidebar and room for two columns. */
export function useWide(): boolean {
  return useWindowDimensions().width >= breakpoints.md;
}

/**
 * The one two-column layout: the list or chart a screen is about in the wide
 * column, what goes with it in the narrow one. On a phone the same content
 * runs one under the other.
 */
export function Columns({
  main,
  side,
  even = false,
  sideFirst = false,
}: {
  main: ReactNode;
  side: ReactNode;
  /** Two columns of the same width. */
  even?: boolean;
  /** On a phone, the side column comes before the main one. */
  sideFirst?: boolean;
}) {
  const wide = useWide();
  if (!wide)
    return (
      <>
        {sideFirst ? side : main}
        {sideFirst ? main : side}
      </>
    );
  return (
    <View style={styles.columns}>
      <View style={styles.column(even ? 1 : 3)}>{main}</View>
      <View style={styles.column(even ? 1 : 2)}>{side}</View>
    </View>
  );
}

/**
 * Splits blocks over two columns of about the same height: each next one goes
 * to the shorter column. `weight` is any measure of its height, such as its rows.
 */
export function splitEvenly(
  blocks: readonly { weight: number; node: ReactNode }[],
): [ReactNode[], ReactNode[]] {
  const left = { weight: 0, nodes: [] as ReactNode[] };
  const right = { weight: 0, nodes: [] as ReactNode[] };
  for (const b of blocks) {
    const target = left.weight <= right.weight ? left : right;
    target.weight += b.weight;
    target.nodes.push(b.node);
  }
  return [left.nodes, right.nodes];
}

const styles = StyleSheet.create((theme) => ({
  columns: { flexDirection: 'row', gap: theme.space.md, alignItems: 'flex-start' },
  column: (flex: number) => ({ flex, minWidth: 0, gap: theme.space.md }),
}));
