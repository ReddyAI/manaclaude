import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Sideways } from './Sideways';

/**
 * Choices on one line. When they don't fit, the row scrolls sideways and runs
 * out to the edge of the screen, so it never wraps onto a second line.
 */
export function ChipRow({
  children,
  inset = 'page',
  accessibilityLabel,
  testID,
}: {
  children: ReactNode;
  /** What the row sits in: a padded page or card it should reach the edges of, or a bare view. */
  inset?: 'page' | 'card' | 'none';
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <Sideways>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.row(inset)}
        contentContainerStyle={styles.content(inset)}
        keyboardShouldPersistTaps="handled"
        accessibilityLabel={accessibilityLabel}
        testID={testID}
      >
        {children}
      </ScrollView>
    </Sideways>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: (inset: 'page' | 'card' | 'none') => ({
    flexGrow: 0,
    marginHorizontal: {
      xs: inset === 'none' ? theme.space.none : -theme.space.lg,
      md:
        inset === 'none' ? theme.space.none : inset === 'card' ? -theme.space.lg : -theme.space.xl,
    },
  }),
  content: (inset: 'page' | 'card' | 'none') => ({
    flexGrow: 1,
    alignItems: 'center',
    gap: theme.space.sm,
    paddingHorizontal: {
      xs: theme.space.lg,
      md: inset === 'card' ? theme.space.lg : theme.space.xl,
    },
  }),
}));
