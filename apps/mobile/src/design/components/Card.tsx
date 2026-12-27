import { createContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import type { SpaceTokens } from '../tokens';
import { PressableScale } from './PressableScale';

export interface CardProps {
  children: ReactNode;
  padding?: keyof SpaceTokens;
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  /** Style of the wrapper a pressable card gets (flex: 1 for cards side by side). */
  containerStyle?: StyleProp<ViewStyle>;
  /** Sunken cards sit inside other cards. */
  tone?: 'surface' | 'sunken' | 'accent';
  testID?: string;
}

/**
 * On Android everything inside a rounded clip is drawn on its own, with a program
 * the graphics chip first has to compile, and scrolling stops for that. Nothing
 * but a pressed row's tint reaches the corners there, so a card cuts them only
 * while a row in it is pressed. Null where it always does, or never has to.
 */
export const CutCorners = createContext<((pressed: boolean) => void) | null>(null);
const LAZY = Platform.OS === 'android';
/** The tint has faded by then. */
const FADED_MS = 500;

function useCutCorners(): [cut: boolean, press: (pressed: boolean) => void] {
  const [cut, setCut] = useState(false);
  const fading = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(fading.current), []);
  const press = useMemo(
    () => (pressed: boolean) => {
      clearTimeout(fading.current);
      if (pressed) setCut(true);
      else fading.current = setTimeout(() => setCut(false), FADED_MS);
    },
    [],
  );
  return [cut, press];
}

/** Surface container. Raised, flat or outlined depending on the look. */
export function Card({
  children,
  padding = 'lg',
  onPress,
  accessibilityLabel,
  style,
  containerStyle,
  tone = 'surface',
  testID,
}: CardProps) {
  const [cut, press] = useCutCorners();
  const rows = padding === 'none';
  const body = (
    <View style={[styles.card(padding, tone, rows && (cut || !LAZY)), style]} testID={testID}>
      {rows && LAZY ? <CutCorners value={press}>{children}</CutCorners> : children}
    </View>
  );
  if (!onPress) return body;
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      pressHaptic="tap"
      containerStyle={containerStyle}
    >
      {body}
    </PressableScale>
  );
}

const styles = StyleSheet.create((theme) => ({
  card: (padding: keyof SpaceTokens, tone: 'surface' | 'sunken' | 'accent', cut: boolean) => ({
    backgroundColor:
      tone === 'sunken'
        ? theme.colors.surfaceSunken
        : tone === 'accent'
          ? theme.colors.accentMuted
          : theme.colors.surface,
    borderRadius: theme.radius.lg,
    padding: theme.space[padding],
    // Rows reach the card's edges, so their pressed tint has to stop at its corners.
    overflow: cut ? 'hidden' : 'visible',
    borderWidth:
      theme.layout.card === 'outlined' && tone === 'surface' ? theme.size.borderWidth : 0,
    borderColor: theme.colors.border,
    boxShadow:
      theme.layout.card === 'raised' && tone === 'surface'
        ? `0px ${theme.layout.shadowOffsetY}px ${theme.layout.shadowRadius}px ${theme.colors.shadow}`
        : undefined,
  }),
}));
