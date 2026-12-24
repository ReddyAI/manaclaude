import type { ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Text } from './Text';

export interface HeroProps {
  /** What the number is. */
  label: string;
  /** The number itself: an Amount or MoneyText of size "hero". */
  children: ReactNode;
  /** One line under the number that says how it is going. */
  caption?: ReactNode;
  /** Right of the label, such as a month switcher. */
  trailing?: ReactNode;
  /** The chart, bar or range switch that belongs to the number. */
  footer?: ReactNode;
  testID?: string;
}

/**
 * The first thing on every main screen: one number, sitting on the page
 * itself so the cards under it read as detail. Same place, same size, always.
 */
export function Hero({ label, children, caption, trailing, footer, testID }: HeroProps) {
  return (
    <View style={styles.hero} testID={testID}>
      <View style={styles.top}>
        <Text variant="label" tone="muted" style={styles.label}>
          {label}
        </Text>
        {trailing}
      </View>
      {children}
      {typeof caption === 'string' ? (
        <Text variant="label" tone="muted">
          {caption}
        </Text>
      ) : (
        caption
      )}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  hero: { gap: theme.space.xs, paddingBottom: theme.space.sm },
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.space.sm },
  label: { flex: 1 },
  footer: { paddingTop: theme.space.md, gap: theme.space.md },
}));
