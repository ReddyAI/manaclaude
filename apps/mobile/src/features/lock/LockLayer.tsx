import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Keyboard, ScrollView, View, type ViewInstance } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { Logo } from '../../design/components/Logo';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { backOnCover, PAGE_LAYER, useFrontLayer, usePassedBy } from '../../design/reach';
import { pauseAssistant } from '../assistant/assistant';
import {
  notNow,
  takeRound,
  tryFinger,
  tryPin,
  useLock,
  useLongestAway,
  waitLeft,
  watchReturns,
} from './lock';
import { lockPhone } from './phone';
import { PinDots, PinPad } from './PinPad';

/** Keeps the lock going, and draws it over the pages. */
export function LockHost() {
  const { theme } = useUnistyles();
  const longest = useLongestAway();
  useEffect(watchReturns, []);
  useEffect(() => {
    lockPhone()
      ?.guard(longest, theme.colors.canvas)
      .catch(() => {});
  }, [longest, theme.colors.canvas]);
  return <LockLayer layer={PAGE_LAYER} />;
}

/**
 * Covers one layer while the app is locked. A sheet is a window of its own on
 * a phone, so each one draws this too, and what was typed there is still there
 * afterwards. Only the one in front asks.
 */
export function LockLayer({ layer }: { layer: number }) {
  const { asks } = useLock();
  const front = useFrontLayer();
  return asks ? <Cover>{layer === front ? <LockScreen key={asks} /> : null}</Cover> : null;
}

function Cover({ children }: { children: ReactNode }) {
  const ref = useRef<ViewInstance>(null);
  // The assistant neither reads this nor presses anything here.
  usePassedBy(ref, 'private');
  return (
    <View style={styles.cover} ref={ref} testID="lock">
      {children}
    </View>
  );
}

/** As soon as the app is in front: Android opens no window over one that isn't. */
function onceInFront(work: () => void): () => void {
  if (AppState.currentState === 'active') {
    work();
    return () => {};
  }
  const watch = AppState.addEventListener('change', (now) => {
    if (now !== 'active') return;
    watch.remove();
    work();
  });
  return () => watch.remove();
}

const clock = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

function LockScreen() {
  const { asks, digits, finger, round } = useLock();
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [left, setLeft] = useState(waitLeft);
  const [forgot, setForgot] = useState(false);
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);
  const shift = useSharedValue(0);
  const shake = useAnimatedStyle(() => ({ transform: [{ translateX: shift.get() }] }));
  const { theme } = useUnistyles();

  const askFinger = useCallback(async () => {
    const got = await tryFinger();
    if (got === 'tired') setNote('Too many tries with the finger. Use your PIN.');
    if (got === 'missing') setNote("The phone can't read a finger right now. Use your PIN.");
    if (got === 'added')
      setNote('A finger was added to this phone. Type your PIN once, then fingers open it again.');
    if (got === 'first') setNote('Type your PIN once. After that your finger opens it again.');
  }, []);

  useEffect(() => {
    Keyboard.dismiss();
    pauseAssistant();
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      backOnCover()?.();
      return true;
    });
    return () => back.remove();
  }, []);
  useEffect(() => {
    // Drawn by then, so Android's own cover can go.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        lockPhone()
          ?.uncover()
          .catch(() => {});
      });
    });
    const stop = onceInFront(() => {
      if (takeRound()) void askFinger();
    });
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [round, askFinger]);
  const waits = left > 0;
  useEffect(() => {
    if (!waits) return undefined;
    const tick = setInterval(() => setLeft(waitLeft()), 500);
    return () => clearInterval(tick);
  }, [waits]);

  const check = async (pin: string) => {
    busy.current = true;
    setChecking(true);
    const right = await tryPin(pin);
    busy.current = false;
    if (right) return;
    setChecking(false);
    haptic('reject');
    const far = theme.space.md;
    const step = { duration: theme.motion.fast / 2 };
    shift.set(
      withSequence(
        withTiming(-far, step),
        withTiming(far, step),
        withTiming(-far / 2, step),
        withTiming(0, step),
      ),
    );
    setTyped('');
    setNote('Wrong PIN');
    setLeft(waitLeft());
  };
  const type = (digit: string) => {
    if (busy.current || typed.length >= digits) return;
    const next = typed + digit;
    setTyped(next);
    setNote(null);
    if (next.length === digits) void check(next);
  };

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="always">
      <VStack gap="md" align="center">
        <Logo size="avatarLg" />
        <Text variant="title" align="center" testID="lock-title">
          Enter your PIN
        </Text>
        {asks === 'open' || !asks ? null : (
          <Text variant="body" tone="muted" align="center">
            {asks === 'show'
              ? "Passbook's own PIN, so nobody but you can see the card's"
              : 'So nobody but you can change the lock'}
          </Text>
        )}
      </VStack>
      <VStack gap="lg" align="center">
        <Animated.View style={shake}>
          <PinDots typed={typed.length} of={digits} />
        </Animated.View>
        <View style={styles.note} accessibilityLiveRegion="polite">
          <Text
            variant="label"
            tone={checking ? 'muted' : 'danger'}
            align="center"
            testID="lock-note"
          >
            {checking
              ? 'Checking'
              : waits
                ? `Too many wrong PINs. Try again in ${clock(left)}.${finger ? ' Your finger still opens it.' : ''}`
                : note}
          </Text>
        </View>
      </VStack>
      <PinPad
        onDigit={type}
        onBack={() => setTyped((t) => t.slice(0, -1))}
        onFinger={finger ? () => void askFinger() : undefined}
        disabled={waits}
      />
      {asks !== 'open' ? (
        <Button label="Cancel" variant="ghost" onPress={notNow} testID="lock-cancel" />
      ) : forgot ? (
        <Text variant="caption" tone="muted" align="center" testID="lock-forgot-how">
          {finger ? 'Open it with your finger, then choose a new PIN under Settings, Lock. ' : ''}
          Without a finger, clear Passbook&apos;s data in the phone&apos;s settings, then connect
          your backend again. Everything on your backend stays.
        </Text>
      ) : (
        <Button
          label="Forgot your PIN?"
          variant="ghost"
          onPress={() => setForgot(true)}
          testID="lock-forgot"
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  cover: { ...StyleSheet.absoluteFillObject, backgroundColor: theme.colors.canvas },
  screen: {
    flexGrow: 1,
    justifyContent: 'space-evenly',
    alignItems: 'center',
    gap: theme.space.xl,
    paddingTop: rt.insets.top + theme.space.xl,
    paddingBottom: rt.insets.bottom + theme.space.lg,
    paddingHorizontal: theme.space.xl,
  },
  // Always as high as two lines, so the keys stay where they are.
  note: { minHeight: theme.type.label.lineHeight * 2, justifyContent: 'center' },
}));
