import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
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
  const body = (
    <View style={[styles.card(padding, tone), style]} testID={testID}>
      {children}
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
  card: (padding: keyof SpaceTokens, tone: 'surface' | 'sunken' | 'accent') => ({
    backgroundColor:
      tone === 'sunken'
        ? theme.colors.surfaceSunken
        : tone === 'accent'
          ? theme.colors.accentMuted
          : theme.colors.surface,
    borderRadius: theme.radius.lg,
    padding: theme.space[padding],
    // Rows reach the card's edges, so their pressed tint has to stop at its corners.
    overflow: padding === 'none' ? 'hidden' : 'visible',
    borderWidth:
      theme.layout.card === 'outlined' && tone === 'surface' ? theme.size.borderWidth : 0,
    borderColor: theme.colors.border,
    boxShadow:
      theme.layout.card === 'raised' && tone === 'surface'
        ? `0px ${theme.layout.shadowOffsetY}px ${theme.layout.shadowRadius}px ${theme.colors.shadow}`
        : undefined,
  }),
}));
