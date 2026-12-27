import { useContext, useEffect, useRef, type ReactNode } from 'react';
import { Platform, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { CutCorners } from './Card';
import { Press, type PressProps } from './Press';

export interface PressableRowProps extends Omit<PressProps, 'style' | 'children'> {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** A finger that starts to scroll has moved on by then, and leaves no tint. */
const HELD_MS = 80;

/** Has the card around the row cut its corners while the row's tint shows. */
function useCardCorners({ onPressIn, onPressOut, onPress }: Partial<PressProps>) {
  const card = useContext(CutCorners);
  const held = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(held.current), []);
  if (!card) return undefined;
  return {
    onPressIn: (e: GestureResponderEvent) => {
      held.current = setTimeout(() => card(true), HELD_MS);
      onPressIn?.(e);
    },
    onPressOut: (e: GestureResponderEvent) => {
      clearTimeout(held.current);
      card(false);
      onPressOut?.(e);
    },
    onPress:
      onPress &&
      ((e: GestureResponderEvent) => {
        // A short tap shows its tint only now.
        card(true);
        card(false);
        onPress(e);
      }),
  };
}

/**
 * Pressable for full-width rows: the row lights up under the finger (the
 * native ripple on Android, a tint elsewhere, and on hover on the web). No
 * shared values, so long lists stay cheap. Cards and buttons use PressableScale.
 */
export function PressableRow({ children, style, ...rest }: PressableRowProps) {
  const { theme } = useUnistyles();
  const corners = useCardCorners(rest);
  return (
    <Press
      {...rest}
      {...corners}
      accessibilityRole={rest.accessibilityRole ?? 'button'}
      android_ripple={{ color: theme.colors.pressed, foreground: true }}
      style={({ pressed }) => [styles.row(pressed && Platform.OS !== 'android'), style]}
    >
      {children}
    </Press>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: (pressed: boolean) => ({
    backgroundColor: pressed ? theme.colors.pressed : 'transparent',
    _web: {
      _hover: { backgroundColor: theme.colors.pressed },
      // Each row is painted by itself, so scrolling a list doesn't paint the other rows again.
      contain: 'paint',
    },
  }),
}));
