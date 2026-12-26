import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  TextInput,
  View,
  type PressableProps,
  type TextInputEndEditingEvent,
  type TextInputInstance,
  type TextInputProps,
  type TextInputSubmitEditingEvent,
  type ViewInstance,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { HIDDEN_VALUE, useReach } from '../reach';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';
import { PressableScale } from './PressableScale';
import { Text } from './Text';

// ---------------------------------------------------------------------------
// Switch
// ---------------------------------------------------------------------------

export interface SwitchProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  testID?: string;
}

export function Switch({
  value,
  onValueChange,
  accessibilityLabel,
  disabled = false,
  testID,
}: SwitchProps) {
  const { theme } = useUnistyles();
  const travel = theme.size.switchWidth - theme.size.switchHeight;
  const x = useSharedValue(value ? travel : 0);
  useEffect(() => {
    x.set(withSpring(value ? travel : 0, theme.motion.spring));
  }, [value, travel, theme.motion.spring, x]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  return (
    <Press
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      // The web build reads only aria-* for the state.
      aria-checked={value}
      aria-disabled={disabled}
      disabled={disabled}
      testID={testID}
      hitSlop={8}
      pressHaptic={value ? 'toggleOff' : 'toggleOn'}
      // As it switches, which is when the finger lifts.
      feel="tap"
      onPress={() => onValueChange(!value)}
    >
      <View style={styles.track(value, disabled)}>
        <Animated.View style={knob}>
          <View style={styles.knob} />
        </Animated.View>
      </View>
    </Press>
  );
}

// ---------------------------------------------------------------------------
// SegmentedControl
// ---------------------------------------------------------------------------

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: SegmentedControlProps<T>) {
  const { theme } = useUnistyles();
  const [width, setWidth] = useState(0);
  const found = options.findIndex((o) => o.value === value);
  const index = Math.max(0, found);
  const gap = theme.space.xxs;
  const thumbWidth = (width - gap * (options.length + 1)) / Math.max(1, options.length);
  const x = useSharedValue(0);
  const placed = useRef(false);
  useEffect(() => {
    if (width === 0) return;
    const to = gap + index * (thumbWidth + gap);
    // The first position is where it starts, not somewhere to slide to.
    x.set(placed.current ? withTiming(to, { duration: theme.motion.normal }) : to);
    placed.current = true;
  }, [index, width, thumbWidth, gap, theme.motion.normal, x]);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  return (
    <View
      style={styles.segmented}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      {width > 0 && found >= 0 ? (
        <Animated.View style={[styles.thumbSlot, slide]} pointerEvents="none">
          <View style={styles.thumb(thumbWidth)} />
        </Animated.View>
      ) : null}
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Press
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={o.label}
            pressHaptic={selected ? undefined : 'selection'}
            onPress={() => {
              if (!selected) onChange(o.value);
            }}
            style={styles.segment}
            reach={{ label: `${accessibilityLabel}: ${o.label}` }}
          >
            {o.icon ? <Icon name={o.icon} size="sm" tone={selected ? 'default' : 'muted'} /> : null}
            <Text variant="label" tone={selected ? 'default' : 'muted'} numberOfLines={1}>
              {o.label}
            </Text>
          </Press>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Chip and Badge
// ---------------------------------------------------------------------------

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  icon?: IconName;
  /** After the label: an x on a chip that a tap takes away. */
  trailingIcon?: IconName;
  accessibilityLabel?: string;
  /** Extra actions for screen readers, such as one that does what a long press does. */
  accessibilityActions?: PressableProps['accessibilityActions'];
  onAccessibilityAction?: PressableProps['onAccessibilityAction'];
  /** For the person alone to press, such as one that sends something out of the app. */
  yours?: boolean;
  testID?: string;
}

export function Chip({
  label,
  selected = false,
  onPress,
  onLongPress,
  icon,
  trailingIcon,
  accessibilityLabel,
  accessibilityActions,
  onAccessibilityAction,
  yours,
  testID,
}: ChipProps) {
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      pressHaptic="selection"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      reach={{ yours }}
      testID={testID}
    >
      <View style={styles.chip(selected)}>
        {icon ? <Icon name={icon} size="xs" tone={selected ? 'onAccent' : 'muted'} /> : null}
        <Text variant="label" tone={selected ? 'onAccent' : 'default'} numeric>
          {label}
        </Text>
        {trailingIcon ? (
          <Icon name={trailingIcon} size="xs" tone={selected ? 'onAccent' : 'muted'} />
        ) : null}
      </View>
    </PressableScale>
  );
}

export type BadgeTone =
  'neutral' | 'accent' | 'income' | 'spending' | 'pending' | 'danger' | 'netWorth';

export function Badge({
  label,
  tone = 'neutral',
  icon,
  align = 'start',
  testID,
}: {
  label: string;
  tone?: BadgeTone;
  icon?: IconName;
  /** 'end' under an amount on the right side of a row. */
  align?: 'start' | 'end';
  testID?: string;
}) {
  const textTone = tone === 'neutral' ? 'muted' : tone;
  return (
    <View style={styles.badge(tone, align)} testID={testID}>
      {icon ? <Icon name={icon} size="xs" tone={textTone} /> : null}
      <Text variant="micro" tone={textTone} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Small coloured dot (legend, status). Pass a theme colour. */
export function Dot({ color }: { color: string }) {
  return <View style={styles.dot(color)} />;
}

// ---------------------------------------------------------------------------
// ProgressBar
// ---------------------------------------------------------------------------

export interface ProgressBarProps {
  /** 0 to 1; above 1 shows as over budget. */
  value: number;
  /** Colour of the fill; pass a theme colour. Defaults to accent, danger when over. */
  color?: string;
  /** Optional marker (0 to 1), e.g. how far through the month we are. */
  marker?: number;
  /**
   * Colour the fill by how the value compares with the marker: green on or
   * under pace, amber ahead of it, red over the limit. A pace worked out
   * elsewhere can be given instead.
   */
  pace?: boolean | Pace;
  accessibilityLabel?: string;
}

/** Ahead of the marker by this much still counts as on pace. */
const PACE_SLACK = 0.1;

export type Pace = 'under' | 'ahead' | 'over';

/**
 * How spending compares with how much of the month has gone. Exactly 100% is a
 * bill paid in full, which is nothing to warn about.
 */
export function paceOf(value: number, marker: number | undefined): Pace {
  if (value > 1) return 'over';
  return marker !== undefined && value !== 1 && value > marker + PACE_SLACK ? 'ahead' : 'under';
}

export function ProgressBar({ value, color, marker, pace, accessibilityLabel }: ProgressBarProps) {
  const { theme } = useUnistyles();
  const clamped = Math.max(0, Math.min(1, value));
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.set(withTiming(clamped, { duration: theme.motion.slow }));
  }, [clamped, theme.motion.slow, shown]);
  // Slides a full-width fill in from the left: a transform, so no layout work per frame.
  const fill = useAnimatedStyle(() => ({
    transform: [{ translateX: `${(shown.get() - 1) * 100}%` as `${number}%` }],
  }));
  const paceColor = {
    under: theme.colors.income,
    ahead: theme.colors.pending,
    over: theme.colors.danger,
  }[typeof pace === 'string' ? pace : paceOf(value, marker)];
  const fillColor = pace
    ? paceColor
    : value > 1
      ? theme.colors.danger
      : (color ?? theme.colors.accent);
  return (
    <View
      style={styles.progressTrack}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
    >
      <Animated.View style={[styles.progressFillBase, fill]}>
        <View style={styles.progressFill(fillColor)} />
      </Animated.View>
      {marker !== undefined && marker > 0 && marker < 1 ? (
        <View style={styles.progressMarker(marker)} />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// TextField
// ---------------------------------------------------------------------------

/** A field's label, the box around what it holds, and what is wrong with it. */
export function FieldFrame({
  label,
  error,
  focused = false,
  children,
  frameRef,
}: {
  label?: string;
  error?: string;
  focused?: boolean;
  children: ReactNode;
  /** The whole field, label and all. */
  frameRef?: Ref<ViewInstance>;
}) {
  return (
    <View style={styles.fieldWrap} ref={frameRef}>
      {label ? (
        <Text variant="label" tone="muted">
          {label}
        </Text>
      ) : null}
      <View style={styles.field(focused, !!error)}>{children}</View>
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** The assistant types without the field ever having the cursor. */
const NOBODY = undefined as unknown as Parameters<NonNullable<TextInputProps['onBlur']>>[0];

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'placeholderTextColor'> {
  label?: string;
  icon?: IconName;
  error?: string;
  /** A small control at the end of the field: a currency switch, an Add button. */
  trailing?: ReactNode;
  /** The inner TextInput, to focus it from a keyboard shortcut. */
  inputRef?: Ref<TextInputInstance>;
  /** Shown to you, but never to the assistant: a gift card's number. */
  secret?: boolean;
}

export function TextField({
  label,
  icon,
  error,
  trailing,
  onFocus,
  onBlur,
  inputRef,
  secret = false,
  ...rest
}: TextFieldProps) {
  const { theme } = useUnistyles();
  const [focused, setFocused] = useState(false);
  const frame = useRef<ViewInstance>(null);
  const { value = '', onChangeText, onEndEditing, onSubmitEditing } = rest;
  useReach(frame, () => ({
    kind: 'field',
    id: rest.testID,
    label: rest.accessibilityLabel ?? label ?? rest.placeholder,
    value: (rest.secureTextEntry || secret) && value ? HIDDEN_VALUE : value,
    disabled: rest.editable === false,
    // What is typed behind dots is a password.
    yours: rest.secureTextEntry,
    type: onChangeText,
    leave: () => {
      onEndEditing?.({ nativeEvent: { text: value } } as TextInputEndEditingEvent);
      onBlur?.(NOBODY);
    },
    submit:
      onSubmitEditing &&
      (() => onSubmitEditing({ nativeEvent: { text: value } } as TextInputSubmitEditingEvent)),
  }));
  return (
    <FieldFrame label={label} error={error} focused={focused} frameRef={frame}>
      {icon ? <Icon name={icon} size="sm" tone="muted" /> : null}
      <TextInput
        {...rest}
        ref={inputRef}
        accessibilityLabel={rest.accessibilityLabel ?? label}
        placeholderTextColor={theme.colors.textMuted}
        selectionColor={theme.colors.accent}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[styles.input, rest.multiline && styles.lines]}
      />
      {trailing ? <View style={styles.fieldEnd}>{trailing}</View> : null}
    </FieldFrame>
  );
}

const styles = StyleSheet.create((theme) => ({
  track: (on: boolean, disabled: boolean) => ({
    width: theme.size.switchWidth,
    height: theme.size.switchHeight,
    borderRadius: theme.radius.pill,
    padding: theme.space.xxs,
    justifyContent: 'center',
    backgroundColor: on ? theme.colors.accent : theme.colors.borderStrong,
    opacity: disabled ? 0.5 : 1,
  }),
  knob: {
    width: theme.size.switchHeight - theme.space.xxs * 2,
    height: theme.size.switchHeight - theme.space.xxs * 2,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceRaised,
    boxShadow: `0px 1px 3px ${theme.colors.overlay}`,
  },
  segmented: {
    width: '100%',
    maxWidth: theme.size.sheetMaxWidth,
    flexDirection: 'row',
    backgroundColor: theme.colors.fill,
    borderRadius: theme.look === 'compact' ? theme.radius.md : theme.radius.pill,
    padding: theme.space.xxs,
    gap: theme.space.xxs,
  },
  thumbSlot: {
    position: 'absolute',
    left: 0,
    top: theme.space.xxs,
    bottom: theme.space.xxs,
  },
  thumb: (width: number) => ({
    flex: 1,
    width,
    borderRadius: theme.look === 'compact' ? theme.radius.sm : theme.radius.pill,
    backgroundColor: theme.colors.segmentThumb,
    boxShadow: theme.scheme === 'light' ? `0px 1px 3px ${theme.colors.border}` : undefined,
  }),
  segment: {
    flex: 1,
    minHeight: theme.size.chipHeight,
    paddingHorizontal: theme.space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.xs,
  },
  chip: (selected: boolean) => ({
    height: theme.size.chipHeight,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.xs,
    backgroundColor: selected ? theme.colors.accent : theme.colors.fill,
    borderWidth: !selected && theme.layout.card === 'outlined' ? theme.size.borderWidth : 0,
    borderColor: theme.colors.border,
  }),
  badge: (tone: BadgeTone, align: 'start' | 'end') => ({
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: align === 'end' ? 'flex-end' : 'flex-start',
    gap: theme.space.xxs,
    height: theme.size.badgeHeight,
    paddingHorizontal: theme.space.sm,
    borderRadius: theme.radius.pill,
    backgroundColor: {
      neutral: theme.colors.fill,
      accent: theme.colors.accentMuted,
      income: theme.colors.incomeMuted,
      spending: theme.colors.spendingMuted,
      pending: theme.colors.pendingMuted,
      danger: theme.colors.dangerMuted,
      netWorth: theme.colors.netWorthMuted,
    }[tone],
  }),
  dot: (color: string) => ({
    width: theme.size.dot,
    height: theme.size.dot,
    borderRadius: theme.radius.pill,
    backgroundColor: color,
  }),
  progressTrack: {
    height: theme.size.progressHeight,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.track,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  progressFillBase: { height: '100%', width: '100%' },
  progressFill: (color: string) => ({
    flex: 1,
    borderRadius: theme.radius.pill,
    backgroundColor: color,
  }),
  progressMarker: (at: number) => ({
    position: 'absolute',
    left: `${at * 100}%` as `${number}%`,
    width: theme.size.focusRing,
    height: '100%',
    backgroundColor: theme.colors.text,
    opacity: 0.5,
  }),
  fieldWrap: { gap: theme.space.xs },
  field: (focused: boolean, error: boolean) => ({
    minHeight: theme.size.inputHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.fill,
    borderWidth: theme.size.focusRing / 2,
    borderColor: error ? theme.colors.danger : focused ? theme.colors.focus : 'transparent',
  }),
  input: {
    flex: 1,
    // Lets the field shrink inside a half-width column on the web instead of spilling over its edge.
    minWidth: 0,
    ...theme.type.body,
    color: theme.colors.text,
    paddingVertical: theme.space.sm,
    // The frame shows the focus. With only the width set, browsers still draw their own ring.
    outlineStyle: 'solid',
    outlineWidth: 0,
  },
  // Grows with its text, as it does by itself on a phone.
  lines: { _web: { fieldSizing: 'content', maxHeight: '40vh' } },
  // As far from the end of the box as from its top and bottom.
  fieldEnd: { marginRight: -theme.space.xs },
}));
