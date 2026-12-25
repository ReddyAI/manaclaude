import type { ReactNode } from 'react';
import { Platform, type StyleProp, type ViewStyle } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { haptic, type HapticEvent } from '../haptics';
import { Press, type PressProps } from './Press';

export interface PressableRowProps extends Omit<PressProps, 'style' | 'children'> {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Haptic fired on press; none by default. */
  pressHaptic?: HapticEvent;
}

/**
 * Pressable for full-width rows: the row lights up under the finger (the
 * native ripple on Android, a tint elsewhere, and on hover on the web). No
 * shared values, so long lists stay cheap. Cards and buttons use PressableScale.
 */
export function PressableRow({
  children,
  style,
  pressHaptic,
  onPress,
  ...rest
}: PressableRowProps) {
  const { theme } = useUnistyles();
  return (
    <Press
      {...rest}
      accessibilityRole={rest.accessibilityRole ?? 'button'}
      android_ripple={{ color: theme.colors.pressed, foreground: true }}
      onPress={
        onPress &&
        ((e) => {
          if (pressHaptic) haptic(pressHaptic);
          onPress(e);
        })
      }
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
