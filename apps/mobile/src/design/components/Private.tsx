import { useRef, type ReactNode } from 'react';
import { View, type StyleProp, type ViewInstance, type ViewStyle } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { usePassedBy } from '../reach';

/**
 * Keys, tokens, logins and codes. The assistant that works the app passes by
 * what is in here: it isn't read, so it is never sent to an AI, and nothing in
 * it is pressed.
 */
export function Private({ children }: { children: ReactNode }) {
  const ref = useRef<ViewInstance>(null);
  usePassedBy(ref, 'private');
  return (
    <View ref={ref} style={styles.stack}>
      {children}
    </View>
  );
}

/** Something the assistant has no use for, such as what a swipe would uncover. */
export function Unread({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<ViewInstance>(null);
  usePassedBy(ref, 'drawn');
  return (
    <View ref={ref} style={style}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  // The same distance as between the cards of a page.
  stack: { gap: theme.space.md },
}));
