import { useIsFocused } from 'expo-router';
import { memo, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { Platform, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { HoldWhileHidden } from '../data/HoldWhileHidden';
import { ScreenShown } from '../design/reach';
import { OnTab } from './cameFrom';
import { useNear, useTabPlace } from './TabSwipe';

/** Longer than the router's fade between tabs. */
const FADED_MS = 400;

/**
 * A tab's screen, kept as drawn. The router hands a tab new props the moment it
 * is opened; the screens read everything from the stores, so drawing the whole
 * screen again for that would only make the tap slower. While another screen is
 * in front it doesn't follow every change either, unless a swipe is bringing
 * it in. `name` is its file under src/app/(tabs)/.
 */
export function tabScreen(name: string, Screen: ComponentType): ComponentType {
  const Kept = memo(Screen);
  return function TabRoute() {
    const shown = useIsFocused();
    const near = useNear(name);
    useTabPlace(name);
    return (
      <OnTab value={name}>
        <ScreenShown value={shown}>
          <SkipWhileHidden shown={shown}>
            <HoldWhileHidden shown={shown || near}>
              <Kept />
            </HoldWhileHidden>
          </SkipWhileHidden>
        </ScreenShown>
      </OnTab>
    );
  };
}

/**
 * The phone takes a tab out of sight off the screen. In a browser the router
 * only makes it see-through, so it went on costing time in every frame of a
 * scroll, and the Tab key and screen readers still reached its buttons. This
 * has the browser skip it once it has faded out. What it worked out stays, so
 * opening the tab again takes no longer.
 */
function SkipWhileHidden({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [faded, setFaded] = useState(false);
  if (shown && faded) setFaded(false);
  useEffect(() => {
    if (shown || Platform.OS !== 'web') return undefined;
    const t = setTimeout(() => setFaded(true), FADED_MS);
    return () => clearTimeout(t);
  }, [shown]);
  if (Platform.OS !== 'web') return children;
  return <View style={[styles.tab, faded && !shown ? styles.skipped : null]}>{children}</View>;
}

const styles = StyleSheet.create({
  tab: { flex: 1 },
  skipped: { _web: { contentVisibility: 'hidden' } },
});
