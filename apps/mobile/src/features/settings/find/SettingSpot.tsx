import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { View, type ViewInstance } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { ScreenShown, ScrollToView } from '../../../design/reach';
import { settingIsThere, settingShown, useIsWanted } from './found';
import type { SettingId } from './settingsIndex';

/** The page has slid in by then. */
const SETTLED_MS = 350;
const TINTED_MS = 1600;

/** Where one setting is on its page, so that the search can scroll to it and tint it. */
export function SettingSpot({ id, children }: { id: SettingId; children: ReactNode }) {
  const box = useRef<ViewInstance>(null);
  const scrollTo = useContext(ScrollToView);
  const front = useContext(ScreenShown);
  const wanted = useIsWanted(id) && front;
  /** Counts the times it was found; each one tints it again. */
  const [times, setTimes] = useState(0);
  useEffect(() => settingIsThere(id), [id]);
  useEffect(() => {
    if (!wanted) return undefined;
    const settle = setTimeout(() => {
      if (box.current) scrollTo?.(box.current);
      setTimes((n) => n + 1);
      settingShown(id);
    }, SETTLED_MS);
    return () => clearTimeout(settle);
  }, [wanted, id, scrollTo]);
  return (
    <View ref={box} testID={`spot-${id}`}>
      {times > 0 ? <Tint key={times} /> : null}
      {children}
    </View>
  );
}

function Tint() {
  const { theme } = useUnistyles();
  const left = useSharedValue(1);
  useEffect(() => {
    left.set(withDelay(TINTED_MS, withTiming(0, { duration: theme.motion.slow })));
  }, [left, theme.motion.slow]);
  const fades = useAnimatedStyle(() => ({ opacity: left.get() }));
  return (
    <Animated.View style={[styles.fill, fades]} pointerEvents="none" testID="setting-tint">
      <View style={styles.tint} />
    </Animated.View>
  );
}

const styles = StyleSheet.create((theme) => ({
  fill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
  tint: { flex: 1, backgroundColor: theme.colors.tabPill },
}));
