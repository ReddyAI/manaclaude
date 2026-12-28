import { router, useIsFocused, type Href } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect, useRef } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { whenStill } from '../../design/scrolling';
import { breakpoints } from '../../design/themes';
import { pageLayout } from '../../features/problems/Boundaries';
import { SidebarCashButton } from '../../features/transactions/CashQuickAdd';
import { TabBar } from '../../navigation/TabBar';
import { TABS } from '../../navigation/tabs';
import { TabSwipe } from '../../navigation/TabSwipe';

/** Wait for the first screen to settle, then build one tab at a time. */
const PRELOAD_AFTER_MS = 1200;
const PRELOAD_EVERY_MS = 250;

/** In the phone's app `TabSwipe` moves and fades the pages. */
const NOTHING_MOVES = () => ({ sceneStyle: {} });
const FADE =
  Platform.OS === 'web'
    ? ({ animation: 'fade' } as const)
    : ({ animation: 'fade', sceneStyleInterpolator: NOTHING_MOVES } as const);

const LATER_TABS = TABS.filter((t) => t.preload);

/**
 * Builds the other tabs in the background once the first screen is up, so the
 * first tap on each one opens it at once. Never while you scroll, and only while
 * the tabs are in front: with a page opened over them, the router would build a
 * second set of tabs, out of sight, that is never used and still follows every
 * change.
 */
function usePreloadedTabs() {
  const inFront = useIsFocused();
  const built = useRef(0);
  useEffect(() => {
    if (!inFront) return undefined;
    let stop = whenStill(function build() {
      const tab = LATER_TABS[built.current];
      if (!tab) return;
      built.current += 1;
      router.prefetch(`/${tab.name}` as Href);
      stop = whenStill(build, PRELOAD_EVERY_MS);
    }, PRELOAD_AFTER_MS);
    return () => stop();
  }, [inFront]);
}

export default function TabsLayout() {
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const wide = width >= breakpoints.md;
  usePreloadedTabs();
  return (
    <TabSwipe>
      <Tabs
        tabBar={(props) => (
          <TabBar
            state={props.state}
            navigateToTab={props.navigateToTab}
            wide={wide}
            sidebarAction={<SidebarCashButton />}
          />
        )}
        screenLayout={pageLayout}
        screenOptions={{
          headerShown: false,
          tabBarPosition: wide ? 'left' : 'bottom',
          sceneStyle: { backgroundColor: theme.colors.canvas },
          ...FADE,
        }}
      >
        {TABS.map((t) => (
          <Tabs.Screen key={t.name} name={t.name} options={{ title: t.title }} />
        ))}
      </Tabs>
    </TabSwipe>
  );
}
