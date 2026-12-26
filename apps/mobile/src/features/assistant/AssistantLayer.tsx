import type { AiTrouble } from '@manaclaude/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, View, type ViewInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { ChipRow } from '../../design/components/ChipRow';
import { Chip } from '../../design/components/Controls';
import { Icon, type IconName } from '../../design/components/Icon';
import { HStack } from '../../design/components/Layout';
import { Text, type TextTone } from '../../design/components/Text';
import { useFrontLayer, type PageNode } from '../../design/reach';
import { ManageUsage } from '../ask/ManageUsage';
import { SpokenField } from '../speech/SpokenField';
import { stopSpeaking } from '../speech/speaking';
import {
  answerAssistant,
  closeAssistant,
  keepAssistant,
  pauseAssistant,
  resumeAssistant,
  stopAssistant,
} from './assistant';
import { rectOf } from './page';
import {
  isAtWork,
  isOver,
  LEAVING_MS,
  useAssistant,
  type AssistantPhase,
  type PointerState,
} from './state';

/**
 * What stays in front while the assistant works: what it is doing, with Stop,
 * and the pointer that shows where it presses. A touch anywhere else pauses it.
 * Every sheet draws one of these too, since a sheet is a window of its own on
 * a phone; only the one in front shows.
 */
export function AssistantLayer({
  layer,
  drawer = false,
}: {
  layer: number;
  /** The layer is a drawer on the right: the bar stays beside it. */
  drawer?: boolean;
}) {
  const state = useAssistant();
  const front = useFrontLayer();
  if (!state || layer !== front) return null;
  return (
    <View style={styles.layer} pointerEvents="box-none" testID="assistant-layer">
      {isAtWork(state.phase) ? (
        <Pressable
          style={styles.layer}
          onPressIn={pauseAssistant}
          accessibilityLabel="Pause the assistant"
          testID="assistant-shield"
        />
      ) : null}
      {state.pointer ? <Pointer at={state.pointer} /> : null}
      <Place low={state.low} drawer={drawer} leaving={state.leaving}>
        <Bar
          phase={state.phase}
          goal={state.goal}
          line={state.line}
          choices={state.choices}
          trouble={state.trouble}
          key={state.phase === 'asking' ? state.line : 'bar'}
        />
      </Place>
    </View>
  );
}

/** Where the bar is. The closing message fades and slides out of it. */
function Place({
  low,
  drawer,
  leaving,
  children,
}: {
  low: boolean;
  drawer: boolean;
  leaving: boolean;
  children: ReactNode;
}) {
  const { theme } = useUnistyles();
  const gone = useSharedValue(0);
  useEffect(() => {
    gone.set(withTiming(leaving ? 1 : 0, { duration: LEAVING_MS }));
  }, [leaving, gone]);
  const away = low ? theme.space.xxl : -theme.space.xxl;
  const fade = useAnimatedStyle(() => ({
    opacity: 1 - gone.get(),
    transform: [{ translateY: gone.get() * away }],
  }));
  return (
    <Animated.View style={[styles.place(low, drawer), fade]} pointerEvents="box-none">
      {children}
    </Animated.View>
  );
}

const LOOK: Record<AssistantPhase, { icon: IconName; tone: TextTone }> = {
  thinking: { icon: 'bot', tone: 'accent' },
  acting: { icon: 'bot', tone: 'accent' },
  asking: { icon: 'bot', tone: 'accent' },
  paused: { icon: 'bot', tone: 'muted' },
  yours: { icon: 'bot', tone: 'pending' },
  done: { icon: 'check', tone: 'income' },
  told: { icon: 'bot', tone: 'accent' },
  stuck: { icon: 'triangle-alert', tone: 'pending' },
};

function Bar({
  phase,
  goal,
  line,
  choices,
  trouble,
}: {
  phase: AssistantPhase;
  goal: string;
  line: string;
  choices: readonly string[];
  trouble?: AiTrouble;
}) {
  const [answer, setAnswer] = useState('');
  const { icon, tone } = LOOK[phase];
  const over = isOver(phase);
  const waits = phase === 'paused' || phase === 'yours';
  const send = () => {
    stopSpeaking();
    answerAssistant(answer);
  };
  return (
    <View
      style={styles.bar}
      // Any touch on it, before a button in it gets the touch.
      onStartShouldSetResponderCapture={() => {
        keepAssistant();
        return false;
      }}
      testID={`assistant-${phase}`}
    >
      <HStack gap="md">
        <Icon name={icon} size="md" tone={tone} />
        <View style={styles.words} accessibilityLiveRegion="polite">
          {isAtWork(phase) ? (
            <Text variant="micro" tone="faint" numberOfLines={1}>
              {goal}
            </Text>
          ) : null}
          <Text
            variant={isAtWork(phase) ? 'label' : 'bodyStrong'}
            numberOfLines={isAtWork(phase) ? 2 : undefined}
            testID="assistant-line"
          >
            {line}
          </Text>
        </View>
        {over ? (
          <Button label="Close" size="sm" onPress={closeAssistant} testID="assistant-close" />
        ) : waits ? null : (
          <Button
            label="Stop"
            size="sm"
            variant="secondary"
            onPress={stopAssistant}
            testID="assistant-stop"
          />
        )}
      </HStack>
      {trouble === 'plan_limit' ? (
        <HStack justify="flex-end">
          <ManageUsage testID="assistant-manage-usage" />
        </HStack>
      ) : null}
      {waits ? (
        <HStack gap="sm" justify="flex-end">
          <Button
            label="Stop"
            size="sm"
            variant="secondary"
            onPress={stopAssistant}
            testID="assistant-stop"
          />
          <Button
            label="Continue"
            size="sm"
            onPress={resumeAssistant}
            testID="assistant-continue"
          />
        </HStack>
      ) : null}
      {phase === 'asking' ? (
        <>
          {choices.length > 0 ? (
            <ChipRow inset="card" accessibilityLabel="Answers">
              {choices.map((c, i) => (
                <Chip
                  key={c}
                  label={c}
                  onPress={() => answerAssistant(c)}
                  testID={`assistant-choice-${i}`}
                />
              ))}
            </ChipRow>
          ) : null}
          <HStack gap="sm">
            <View style={styles.words}>
              <SpokenField
                accessibilityLabel="Your answer"
                placeholder={choices.length > 0 ? 'Or type an answer' : 'Your answer'}
                value={answer}
                onChangeText={setAnswer}
                onSubmitEditing={send}
                autoFocus={choices.length === 0}
                multiline
                returnKeyType="send"
                submitBehavior="submit"
                // The browser's own way to say that Enter sends it.
                blurOnSubmit
                testID="assistant-answer"
              />
            </View>
            <IconButton
              icon="arrow-up"
              variant="primary"
              accessibilityLabel="Send the answer"
              disabled={!answer.trim()}
              onPress={send}
              testID="assistant-send"
            />
          </HStack>
        </>
      ) : null}
    </View>
  );
}

/** Glides to what is pressed next, and gives a ring with each press. */
function Pointer({ at }: { at: PointerState }) {
  const { theme } = useUnistyles();
  const { normal, slow } = theme.motion;
  const ref = useRef<ViewInstance>(null);
  const x = useSharedValue(at.from.x);
  const y = useSharedValue(at.from.y);
  const ring = useSharedValue(0);
  const { to, presses } = at;

  useEffect(() => {
    // Both are measured from the same corner, so the difference holds in a sheet's window too.
    const corner = rectOf(ref.current as PageNode | null) ?? { x: 0, y: 0 };
    x.set(withTiming(to.x - corner.x, { duration: normal }));
    y.set(withTiming(to.y - corner.y, { duration: normal }));
  }, [to.x, to.y, normal, x, y]);
  useEffect(() => {
    if (presses === 0) return;
    ring.set(1);
    ring.set(withTiming(0, { duration: slow }));
  }, [presses, ring, slow]);

  const place = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }],
  }));
  const pulse = useAnimatedStyle(() => ({
    opacity: ring.get(),
    transform: [{ scale: 2 - ring.get() }],
  }));
  return (
    <View style={styles.layer} pointerEvents="none" ref={ref}>
      <Animated.View style={[styles.pointer, place]} testID="assistant-pointer">
        <Animated.View style={[styles.ring, pulse]} />
        <View style={styles.dot} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  layer: { ...StyleSheet.absoluteFillObject },
  place: (low: boolean, drawer: boolean) => ({
    position: 'absolute',
    left: 0,
    right: drawer ? theme.size.drawerWidth : 0,
    ...(low
      ? { bottom: rt.insets.bottom + theme.space.lg }
      : { top: rt.insets.top + theme.space.sm }),
    alignItems: 'center',
    paddingHorizontal: theme.space.sm,
  }),
  bar: {
    width: '100%',
    maxWidth: theme.size.sheetMaxWidth,
    gap: theme.space.md,
    paddingVertical: theme.space.md,
    paddingHorizontal: theme.space.lg,
    borderRadius: theme.radius.lg,
    borderWidth: theme.size.borderWidth,
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.surfaceRaised,
    boxShadow: `0px 4px 24px ${theme.colors.shadow}`,
  },
  words: { flex: 1, minWidth: 0 },
  // Its middle is the spot that is pressed.
  pointer: {
    position: 'absolute',
    left: -theme.size.avatarMd / 2,
    top: -theme.size.avatarMd / 2,
    width: theme.size.avatarMd,
    height: theme.size.avatarMd,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentMuted,
    borderWidth: theme.size.focusRing,
    borderColor: theme.colors.accent,
  },
  dot: {
    width: theme.size.iconMd,
    height: theme.size.iconMd,
    borderRadius: theme.radius.pill,
    // The accent would not show on a button that has it.
    backgroundColor: theme.colors.text,
    borderWidth: theme.size.focusRing,
    borderColor: theme.colors.canvas,
    boxShadow: `0px 2px 8px ${theme.colors.shadow}`,
  },
}));
