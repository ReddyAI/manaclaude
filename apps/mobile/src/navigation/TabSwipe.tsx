import { router, type Href } from 'expo-router';
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { Keyboard, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { InnerScreen, ScreenContext, type ScreenProps } from 'react-native-screens';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { haptic } from '../design/haptics';
import { breakpoints } from '../design/themes';
import { isHeld, onHolds, useHoldTabs } from './holdTabs';
import { landingMs, pulled, turns } from './swipe';
import { TABS } from './tabs';

/**
 * Turning to the tab beside this one with the finger, in the phone's app. The
 * page follows the finger, together with the one it uncovers, and can be slid
 * back. What scrolls sideways itself (charts, filters, the row of coming bills)
 * takes the finger sooner, and so does scrolling up or down.
 *
 * The router keeps tabs out of sight off the window, so that they cost nothing.
 * The next one is put back on it when a swipe begins, and only once it is drawn
 * does anything move.
 */

/** The pages in the order of the bottom bar. The others (Settings, Net worth) aren't in the row. */
const ROW = TABS.filter((t) => t.bar).map((t) => t.name);

/** Sideways this far it is a swipe. A chart starts after 4, a sideways list after 8, a row to review after 10. */
const START = 18;
/** Up or down this far first, it is none any more. */
const GIVE_UP = 14;
/** The edges of the screen are Android's, for Back. */
const EDGE = 24;
/** The page the finger uncovers is drawn, and the ones it moves catch up with it. */
const CATCH_UP_MS = 90;
/** As long as the router takes from one tab to another. */
const FADE_MS = 150;

interface Swipe {
  /** The page being pulled in, by its name. */
  near: () => string | null;
  subscribe: (listener: () => void) => () => void;
  /** A page is there to be pulled in. */
  built: (name: string) => void;
  /** It is on the window and drawn. */
  drawn: (name: string) => void;
  /** The router has this tab in front now. `open` opens another one. */
  follow: (name: string | null, open: (name: string) => void) => void;
  /** Where in the row the pages stand, such as 1.3; -1 while no finger moves them. */
  where: SharedValue<number>;
  width: SharedValue<number>;
}

const SwipeContext = createContext<Swipe | null>(null);
export const useTabSwipe = (): Swipe | null => useContext(SwipeContext);

/** Whether this tab is being pulled in, so its page has to be as it is now. */
export function useNear(name: string): boolean {
  const swipe = useContext(SwipeContext);
  const look = () => swipe?.near() === name;
  return useSyncExternalStore(swipe?.subscribe ?? NEVER, look, look);
}
const NEVER = () => () => {};

/** Around the router's tabs. In a browser it does nothing. */
export function TabSwipe({ children }: { children: ReactNode }) {
  if (Platform.OS === 'web') return children;
  return <SwipeArea>{children}</SwipeArea>;
}

function SwipeArea({ children }: { children: ReactNode }) {
  const screen = useWindowDimensions();
  const [keyboard, setKeyboard] = useState(false);
  // Wide screens have the sidebar.
  useHoldTabs(keyboard || screen.width >= breakpoints.md);
  useEffect(() => {
    const watch = [
      Keyboard.addListener('keyboardDidShow', () => setKeyboard(true)),
      Keyboard.addListener('keyboardDidHide', () => setKeyboard(false)),
    ];
    return () => watch.forEach((w) => w.remove());
  }, []);

  // Not a shared value: the gesture would miss a change made before it listens.
  const [on, setOn] = useState(false);
  const width = useSharedValue(screen.width);
  /** The page in front, and the one the finger goes to; -1 for none. */
  const from = useSharedValue(-1);
  const to = useSharedValue(-1);
  /** Where the finger's way is counted from, so nothing jumps. */
  const start = useSharedValue(0);
  /** The finger has become a swipe, and the next move says which way. */
  const undecided = useSharedValue(false);
  /** The part of the page that is pulled in. */
  const part = useSharedValue(0);
  /** The finger has let go, and the page is on its way in. */
  const landing = useSharedValue(false);
  /** From 0 to 1 once the page beside this one is drawn. */
  const ready = useSharedValue(0);
  const where = useDerivedValue(() =>
    to.get() < 0 ? -1 : from.get() + (to.get() - from.get()) * part.get() * ready.get(),
  );

  const [swipe] = useState(() => {
    let near: string | null = null;
    /** Undefined until the router says. */
    let front: string | null | undefined;
    let open: ((name: string) => void) | null = null;
    const pages = new Set<string>();
    const listeners = new Set<() => void>();
    const setNear = (name: string | null) => {
      near = name;
      for (const l of listeners) l();
    };
    const rest = (was: number, at: number) => {
      'worklet';
      // The next swipe may have begun already, on the screen's own thread.
      if (to.get() !== was) return;
      from.set(at);
      to.set(-1);
    };
    /** Nothing moves any more. */
    const over = () => {
      scheduleOnUI(rest, near === null ? -1 : ROW.indexOf(near), front ? ROW.indexOf(front) : -1);
      setNear(null);
    };
    const permit = () => {
      console.log('SWIPE permit', front, Boolean(front) && ROW.includes(front!), front && isHeld(front));
      setOn(Boolean(front) && ROW.includes(front!) && !isHeld(front!));
    };
    return {
      where,
      width,
      near: () => near,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      built: (name: string) => void pages.add(name),
      drawn(name: string) {
        console.log('SWIPE drawn', name, near);
        if (near === name) ready.set(withTiming(1, { duration: CATCH_UP_MS }));
      },
      follow(name: string | null, how: (name: string) => void) {
        console.log('SWIPE follow', name, 'was', front, 'near', near);
        open = how;
        if (front === name) return;
        front = name;
        permit();
        const brought = near;
        if (brought === null) over();
        // Once the router has drawn it, whether it is the one the finger brought or another one.
        else
          requestAnimationFrame(() => {
            if (near === brought) over();
          });
      },
      permit,
      begins(i: number) {
        console.log('SWIPE begins', i);
        const name = ROW[i]!;
        if (!pages.has(name)) router.prefetch(`/${name === 'index' ? '' : name}` as Href);
        setNear(name);
      },
      lands(i: number) {
        console.log('SWIPE lands', i, front);
        const name = ROW[i]!;
        if (front === name) return;
        haptic('selection');
        open?.(name);
      },
      goesBack(i: number) {
        console.log('SWIPE goesBack', i, near);
        if (near === ROW[i]) over();
      },
    };
  });

  useEffect(() => {
    width.set(screen.width);
  }, [screen.width, width]);
  useEffect(() => onHolds(swipe.permit), [swipe]);

  const last = ROW.length - 1;
  const { begins, lands, goesBack } = swipe;
  /** The page goes where the finger is. `gone` is its way since the swipe began. */
  const pull = (gone: number) => {
    'worklet';
    const moved = gone - start.get();
    if (undecided.get()) {
      if (moved === 0) return;
      undecided.set(false);
      const at = from.get();
      const next = at + (moved < 0 ? 1 : -1);
      const before = to.get();
      // Caught again on its way back: it goes on from there.
      if (next === before) start.set(start.get() + (next - at) * part.get() * width.get());
      else {
        const some = at >= 0 && next >= 0 && next <= last;
        part.set(0);
        ready.set(0);
        to.set(some ? next : -1);
        if (some) scheduleOnRN(begins, next);
        else if (before >= 0 && before !== at) scheduleOnRN(goesBack, before);
      }
    }
    if (to.get() < 0) return;
    part.set(pulled(gone - start.get(), width.get(), to.get() - from.get()));
  };
  console.log('SWIPE drawn with on', on, screen.width);
  const pan = usePanGesture({
    onBegin: (e) => {
      'worklet';
      console.log('SWIPE onBegin', e.x, e.y, from.get(), to.get());
    },
    onFinalize: (e) => {
      'worklet';
      console.log('SWIPE onFinalize', e.canceled, from.get(), to.get());
    },
    enabled: on,
    maxPointers: 1,
    activeOffsetX: [-START, START],
    failOffsetY: [-GIVE_UP, GIVE_UP],
    hitSlop: { left: -EDGE, right: -EDGE },
    onActivate: (e) => {
      'worklet';
      cancelAnimation(part);
      console.log('SWIPE onActivate', e.translationX, from.get(), to.get());
      // Here the way it has gone reads 0, on Android at least.
      start.set(e.translationX);
      undecided.set(true);
      if (to.get() < 0 || !landing.get()) return;
      // Swiped again while the last page was still on its way in: it is there now.
      landing.set(false);
      part.set(1);
      from.set(to.get());
      scheduleOnRN(lands, to.get());
    },
    onUpdate: (e) => {
      'worklet';
      console.log('SWIPE onUpdate', e.translationX, start.get(), undecided.get(), to.get(), part.get());
      pull(e.translationX);
    },
    onDeactivate: (e) => {
      'worklet';
      // A quick one can be over before it was ever told of a move.
      console.log('SWIPE onDeactivate', e.translationX, e.velocityX, e.canceled, to.get());
      pull(e.translationX);
      const next = to.get();
      if (next < 0) return;
      const speed = (-e.velocityX * (next - from.get())) / Math.max(1, width.get());
      const go = !e.canceled && turns(part.get(), speed);
      landing.set(go);
      const ms = landingMs(go ? 1 - part.get() : part.get(), speed);
      const lift = { duration: ms, easing: Easing.out(Easing.cubic) };
      part.set(
        withTiming(go ? 1 : 0, lift, (finished) => {
          'worklet';
          if (finished) scheduleOnRN(go ? lands : goesBack, next);
        }),
      );
    },
  });

  return (
    <SwipeContext.Provider value={swipe}>
      <ScreenContext.Provider value={Scene}>
        <GestureDetector gesture={pan}>
          <View style={styles.fill} collapsable={false}>
            {children}
          </View>
        </GestureDetector>
      </ScreenContext.Provider>
    </SwipeContext.Provider>
  );
}

/** Tells the scene around a tab's page which tab it is. */
const PlaceContext = createContext<(name: string) => void>(() => {});
export function useTabPlace(name: string): void {
  const tell = useContext(PlaceContext);
  useLayoutEffect(() => tell(name), [tell, name]);
}

const ON_TOP = 2;
const VISIBLE = 1;

/**
 * Takes the place of the router's own screen around each tab's page. It is on
 * the window while its page is being pulled in as well, moves with the finger,
 * and fades when the tab was tapped.
 */
const Scene = forwardRef<ComponentRef<typeof InnerScreen>, ScreenProps>(function Scene(
  { children, activityState, ...props },
  ref,
) {
  const swipe = useContext(SwipeContext)!;
  const front = activityState === ON_TOP;
  const [name, setName] = useState<string | null>(null);
  const place = name === null ? -1 : ROW.indexOf(name);
  const look = () => name !== null && swipe.near() === name;
  const near = useSyncExternalStore(swipe.subscribe, look, look);
  const { where, width } = swipe;

  const fade = useSharedValue(front ? 1 : 0);
  useEffect(() => {
    const seen = front ? 1 : 0;
    // One that the finger brought is there already, and the other one is off the screen.
    fade.set(swipe.near() === null ? withTiming(seen, { duration: FADE_MS }) : seen);
  }, [front, fade, swipe]);

  useEffect(() => {
    if (name !== null) swipe.built(name);
  }, [name, swipe]);
  useEffect(() => {
    if (!near || front || name === null) return undefined;
    // It goes on the window with the next frame, and is drawn in the one after that.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => swipe.drawn(name));
    });
    return () => cancelAnimationFrame(frame);
  }, [near, front, name, swipe]);

  const moves = useAnimatedStyle(() => {
    const at = where.get();
    if (at < 0 || place < 0) return { opacity: fade.get(), transform: [{ translateX: 0 }] };
    const away = place - at;
    return {
      opacity: Math.abs(away) < 1 ? 1 : 0,
      transform: [{ translateX: away * width.get() }],
    };
  });

  return (
    <InnerScreen {...props} ref={ref} activityState={near && !front ? VISIBLE : activityState}>
      <ScreenContext.Provider value={InnerScreen}>
        <PlaceContext.Provider value={setName}>
          <Animated.View style={[styles.fill, moves]}>{children}</Animated.View>
        </PlaceContext.Provider>
      </ScreenContext.Provider>
    </InnerScreen>
  );
});

const styles = StyleSheet.create({ fill: { flex: 1 } });
