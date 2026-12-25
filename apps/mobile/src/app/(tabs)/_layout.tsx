import { router, type Href } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { useWindowDimensions } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { breakpoints } from '../../design/themes';
import { SidebarCashButton } from '../../features/transactions/CashQuickAdd';
import { TabBar } from '../../navigation/TabBar';
import { TABS } from '../../navigation/tabs';

/** Wait for the first screen to settle, then build one tab at a time. */
const PRELOAD_AFTER_MS = 1200;
const PRELOAD_EVERY_MS = 250;

/**
 * Builds the other bottom-bar tabs in the background once the first screen is
 * up, so the first tap on each one opens it at once.
 */
function usePreloadedTabs() {
  useEffect(() => {
    const timers = TABS.filter((t) => t.bar && t.name !== 'index').map((t, i) =>
      setTimeout(
        () => router.prefetch(`/${t.name}` as Href),
        PRELOAD_AFTER_MS + i * PRELOAD_EVERY_MS,
      ),
    );
    return () => timers.forEach(clearTimeout);
  }, []);
}

export default function TabsLayout() {
  const { theme } = useUnistyles();
  const { width } = useWindowDimensions();
  const wide = width >= breakpoints.md;
  usePreloadedTabs();
  return (
    <Tabs
      tabBar={(props) => (
        <TabBar
          state={props.state}
          navigateToTab={props.navigateToTab}
          wide={wide}
          sidebarAction={<SidebarCashButton />}
        />
      )}
      screenOptions={{
        headerShown: false,
        tabBarPosition: wide ? 'left' : 'bottom',
        sceneStyle: { backgroundColor: theme.colors.canvas },
        animation: 'fade',
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.title }} />
      ))}
    </Tabs>
  );
}
