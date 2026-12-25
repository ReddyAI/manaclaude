import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import type { SpaceTokens } from '../tokens';

type Gap = keyof SpaceTokens;

interface StackProps {
  children?: ReactNode;
  gap?: Gap;
  align?: 'flex-start' | 'center' | 'flex-end' | 'stretch' | 'baseline';
  justify?: 'flex-start' | 'center' | 'flex-end' | 'space-between' | 'space-around';
  wrap?: boolean;
  flex?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Vertical stack with theme spacing. */
export function VStack({
  children,
  gap = 'none',
  align,
  justify,
  flex,
  style,
  testID,
}: StackProps) {
  return (
    <View style={[styles.stack('column', gap, align, justify, false, flex), style]} testID={testID}>
      {children}
    </View>
  );
}

/** Horizontal stack with theme spacing. */
export function HStack({
  children,
  gap = 'sm',
  align = 'center',
  justify,
  wrap = false,
  flex,
  style,
  testID,
}: StackProps) {
  return (
    <View style={[styles.stack('row', gap, align, justify, wrap, flex), style]} testID={testID}>
      {children}
    </View>
  );
}

/** Flexible empty space. */
export function Spacer() {
  return <View style={styles.spacer} />;
}

/**
 * Puts a hairline between its children and none under the last. For blocks
 * with buttons or several lines each; plain rows need no lines.
 */
export function Divided({ children }: { children: ReactNode }) {
  return Children.toArray(children).map((child, i) => (
    <Fragment key={isValidElement(child) && child.key !== null ? child.key : i}>
      {i > 0 ? <Divider /> : null}
      {child}
    </Fragment>
  ));
}

/**
 * Holds a page's long list. Rows carry a phone's side margin; on a wider
 * screen this adds the rest, so they line up with the page's title.
 */
export function ListInset({ children }: { children: ReactNode }) {
  return <View style={styles.listInset}>{children}</View>;
}

export function Divider({ inset = 'none' }: { inset?: Gap }) {
  return <View style={styles.divider(inset)} />;
}

const styles = StyleSheet.create((theme) => ({
  stack: (
    direction: 'row' | 'column',
    gap: Gap,
    align: StackProps['align'],
    justify: StackProps['justify'],
    wrap: boolean,
    flex: number | undefined,
  ) => ({
    flexDirection: direction,
    gap: theme.space[gap],
    alignItems: align,
    justifyContent: justify,
    flexWrap: wrap ? 'wrap' : 'nowrap',
    flex,
  }),
  spacer: { flex: 1 },
  listInset: {
    flex: 1,
    paddingHorizontal: { xs: 0, md: theme.space.xl - theme.space.lg },
  },
  divider: (inset: Gap) => ({
    height: theme.size.hairline,
    backgroundColor: theme.colors.border,
    marginLeft: theme.space[inset],
  }),
}));
