import { useRef } from 'react';
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type ViewInstance,
} from 'react-native';
import { useReach, type Control } from '../reach';

export interface PressProps extends PressableProps {
  /** What the assistant should know about it beyond its label, role and state. */
  reach?: Partial<Control>;
}

/** A press the assistant makes has no finger behind it. */
const NO_EVENT = undefined as unknown as GestureResponderEvent;

/**
 * React Native's Pressable, which the assistant can press too. Every button,
 * row and tile is one of these.
 */
export function Press({ reach, ...props }: PressProps) {
  const ref = useRef<ViewInstance>(null);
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
  return <Pressable {...props} ref={ref} />;
}
