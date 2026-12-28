import { createContext, useContext, useRef, type Context } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  type GestureResponderEvent,
  type PressableProps,
  type ViewInstance,
} from 'react-native';
import { notePress } from '../../data/steps';
import { haptic, tapWith, type HapticEvent } from '../haptics';
import { useReach, type Control } from '../reach';

export interface PressProps extends PressableProps {
  /** What the assistant should know about it beyond its label, role and state. */
  reach?: Partial<Control>;
  /** Vibration of a tap, unless what it does vibrates in its own way. None by default. */
  pressHaptic?: HapticEvent;
  /**
   * When it vibrates: 'touch' as the finger lands, 'tap' as it lifts. By itself
   * it's on touch, except where the finger may be starting to scroll, and on
   * buttons that save, which say so when it's done.
   */
  feel?: 'touch' | 'tap';
}

/** Not null inside something that scrolls. React Native has it, its web version doesn't. */
const Scrolls =
  (ScrollView as unknown as { Context?: Context<unknown> }).Context ?? createContext<unknown>(null);

/** A press the assistant makes has no finger behind it. */
const NO_EVENT = undefined as unknown as GestureResponderEvent;

/** React Native for the web leaves `accessibilityState` out, so a browser's screen reader gets it in ARIA's terms. */
function ariaState({ accessibilityRole: role, accessibilityState: state }: PressableProps) {
  if (Platform.OS !== 'web' || !state) return undefined;
  const on = typeof state.checked === 'boolean' ? state.checked : state.selected;
  return {
    'aria-busy': state.busy,
    'aria-expanded': state.expanded,
    ...(role === 'radio' || role === 'checkbox' || role === 'switch'
      ? { 'aria-checked': on }
      : role === 'tab'
        ? { 'aria-selected': on }
        : role === 'link'
          ? { 'aria-current': on ? ('page' as const) : undefined }
          : { 'aria-pressed': on }),
  };
}

/**
 * React Native's Pressable, which the assistant can press too. Every button,
 * row and tile is one of these.
 */
export function Press({ reach, pressHaptic, feel, ...given }: PressProps) {
  const ref = useRef<ViewInstance>(null);
  const scrolls = useContext(Scrolls) !== null;
  const onTouch = pressHaptic && (feel ?? (scrolls || reach?.saves ? 'tap' : 'touch')) === 'touch';
  const felt = useRef(false);
  const { onPressIn, onPress } = given;
  const props: PressableProps = {
    ...given,
    onPressIn: onTouch
      ? (e) => {
          haptic(pressHaptic);
          felt.current = true;
          onPressIn?.(e);
        }
      : onPressIn,
    onPress:
      onPress &&
      ((e) => {
        const already = felt.current;
        felt.current = false;
        notePress(given.testID);
        tapWith(pressHaptic, () => onPress(e), already);
      }),
  };
  useReach(ref, () => {
    const { accessibilityRole: role, accessibilityState: state = {}, onPress } = props;
    return {
      kind: role === 'switch' ? 'switch' : role === 'radio' ? 'option' : 'button',
      id: props.testID,
      label: props.accessibilityLabel,
      on: typeof state.checked === 'boolean' ? state.checked : state.selected,
      disabled: Boolean(props.disabled || state.disabled),
      busy: state.busy,
      press:
        onPress &&
        (() => {
          props.onPressIn?.(NO_EVENT);
          onPress?.(NO_EVENT);
          props.onPressOut?.(NO_EVENT);
        }),
      ...reach,
    };
  });
  return <Pressable {...props} {...ariaState(given)} ref={ref} />;
}
