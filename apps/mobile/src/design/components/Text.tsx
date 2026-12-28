import { useRef } from 'react';
import {
  Text as RNText,
  type GestureResponderEvent,
  type TextInstance,
  type TextProps as RNTextProps,
} from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { notePress } from '../../data/steps';
import { useReach } from '../reach';
import type { AppTheme } from '../themes';
import type { TypeVariant } from '../tokens';

export type TextTone =
  | 'default'
  | 'muted'
  | 'faint'
  | 'accent'
  | 'income'
  | 'spending'
  | 'netWorth'
  | 'pending'
  | 'danger'
  | 'inverse'
  | 'onAccent';

export interface TextProps extends RNTextProps {
  variant?: TypeVariant;
  tone?: TextTone;
  /** Tabular figures, for anything that lines up in columns. MoneyText always sets it. */
  numeric?: boolean;
  align?: 'left' | 'center' | 'right';
  uppercase?: boolean;
}

export function toneColor(theme: AppTheme, tone: TextTone): string {
  const c = theme.colors;
  switch (tone) {
    case 'muted':
      return c.textMuted;
    case 'faint':
      return c.textFaint;
    case 'accent':
      return c.accent;
    case 'income':
      return c.income;
    case 'spending':
      return c.spending;
    case 'netWorth':
      return c.netWorth;
    case 'pending':
      return c.pending;
    case 'danger':
      return c.danger;
    case 'inverse':
      return c.textInverse;
    case 'onAccent':
      return c.onAccent;
    default:
      return c.text;
  }
}

export function Text({
  variant = 'body',
  tone = 'default',
  numeric = false,
  align,
  uppercase = false,
  style,
  ...rest
}: TextProps) {
  const Words = rest.onPress ? WordLink : RNText;
  return <Words {...rest} style={[styles.text(variant, tone, numeric, align, uppercase), style]} />;
}

/** Words that can be pressed ("See all"), which the assistant can press too. */
function WordLink({ onPress, ...rest }: RNTextProps) {
  const ref = useRef<TextInstance>(null);
  const props: RNTextProps = {
    ...rest,
    onPress: (e) => {
      notePress(rest.testID);
      onPress?.(e);
    },
  };
  useReach(ref, () => ({
    kind: 'button',
    id: props.testID,
    label: props.accessibilityLabel,
    disabled: Boolean(props.disabled),
    press: () => props.onPress?.(undefined as unknown as GestureResponderEvent),
  }));
  return <RNText {...props} ref={ref} />;
}

const styles = StyleSheet.create((theme) => ({
  text: (
    variant: TypeVariant,
    tone: TextTone,
    numeric: boolean,
    align: 'left' | 'center' | 'right' | undefined,
    uppercase: boolean,
  ) => ({
    ...theme.type[variant],
    color: toneColor(theme, tone),
    fontVariant: numeric ? ['tabular-nums'] : [],
    textAlign: align,
    textTransform: uppercase ? 'uppercase' : 'none',
  }),
}));
