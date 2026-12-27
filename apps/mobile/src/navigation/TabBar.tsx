import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Icon } from '../design/components/Icon';
import { Text } from '../design/components/Text';
import { haptic } from '../design/haptics';
import { cameFrom } from './cameFrom';
import { openSidebarLink } from './PushedSidebar';
import { Sidebar } from './Sidebar';
import { tabReselected } from './tabReselect';
import { barTabFor, TABS, type TabDef } from './tabs';
import { useTabSwipe } from './TabSwipe';
import { Press } from '../design/components/Press';

interface TabBarProps {
  state: { index: number; routes: { key: string; name: string }[] };
  navigateToTab: (routeKey: string) => void;
  wide: boolean;
  /** Shown in the sidebar, under the app's name. */
  sidebarAction?: ReactNode;
}

const BAR = TABS.filter((t) => t.bar);

/** Five labels share a phone's width, so they grow only this far with the phone's text size. */
const LABEL_GROWTH = 1.15;

/** Bottom bar on phones, sidebar on wide screens. */
export function TabBar({ state, navigateToTab, wide, sidebarAction }: TabBarProps) {
  const activeName = state.routes[state.index]?.name;
  const swipe = useTabSwipe();
  useEffect(() => {
    swipe?.follow(activeName ?? null, (name) => {
      const route = state.routes.find((r) => r.name === name);
      if (route) navigateToTab(route.key);
    });
  }, [swipe, activeName, state.routes, navigateToTab]);
  const go = (tab: TabDef) => {
    const route = state.routes.find((r) => r.name === tab.name);
    if (!route) return;
    if (route.name === activeName) {
      tabReselected(tab.name);
      return;
    }
    haptic('selection');
    navigateToTab(route.key);
  };

  if (wide)
    return (
      <Sidebar
        activeName={activeName ?? null}
        action={sidebarAction}
        onSelect={go}
        onOpenLink={openSidebarLink}
      />
    );
  // Settings has no place of its own in the bar; the tab it was opened from stays marked.
  const marked = barTabFor(activeName === 'settings' ? cameFrom() : activeName);
  return <BottomBar active={marked} onSelect={go} />;
}

/** The phone's bar. The pill behind the icon slides to the tab you tap, or along with a swipe. */
function BottomBar({
  active,
  onSelect,
}: {
  active: string | undefined;
  onSelect: (tab: TabDef) => void;
}) {
  const { theme } = useUnistyles();
  const [width, setWidth] = useState(0);
  const slot = width / BAR.length;
  const index = Math.max(
    0,
    BAR.findIndex((t) => t.name === active),
  );
  const x = useSharedValue(0);
  const placed = useRef(false);
  const swipe = useTabSwipe();
  const where = swipe?.where;
  useEffect(() => {
    if (slot === 0) return;
    const to = index * slot;
    // A swipe has moved it there already.
    const slides = placed.current && !swipe?.near();
    x.set(slides ? withTiming(to, { duration: theme.motion.normal }) : to);
    placed.current = true;
  }, [index, slot, theme.motion.normal, x, swipe]);
  const slide = useAnimatedStyle(() => {
    const at = where?.get() ?? -1;
    return { transform: [{ translateX: at < 0 ? x.get() : at * slot }] };
  });

  return (
    <View
      style={styles.bar}
      accessibilityRole="tablist"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      {slot > 0 ? (
        <Animated.View style={[styles.pillSlot, slide]} pointerEvents="none">
          <View style={styles.pillArea(slot)}>
            <View style={styles.pill} />
          </View>
        </Animated.View>
      ) : null}
      {BAR.map((tab) => {
        const selected = tab.name === active;
        return (
          <Press
            key={tab.name}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.title}
            pressHaptic="selection"
            onPress={() => onSelect(tab)}
            style={styles.item}
            testID={`tab-${tab.name}`}
          >
            <View style={styles.icon}>
              <Icon name={tab.icon} size="md" tone={selected ? 'default' : 'faint'} />
            </View>
            <Text
              variant="micro"
              tone={selected ? 'default' : 'faint'}
              numberOfLines={1}
              maxFontSizeMultiplier={LABEL_GROWTH}
              style={styles.label}
            >
              {tab.title}
            </Text>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create((theme, rt) => ({
  bar: {
    flexDirection: 'row',
    backgroundColor: theme.colors.tabBar,
    borderTopWidth: theme.size.hairline,
    borderTopColor: theme.colors.border,
    paddingBottom: rt.insets.bottom,
    minHeight: theme.size.tabBarHeight + rt.insets.bottom,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    gap: theme.space.xxs,
    paddingTop: theme.space.sm,
  },
  icon: { height: theme.size.iconMd + theme.space.sm, justifyContent: 'center' },
  // "Transactions" is a hair wider than its fifth of a 360-wide phone with the usual spacing.
  label: { letterSpacing: 0 },
  pillSlot: { position: 'absolute', left: 0, top: theme.space.sm },
  pillArea: (width: number) => ({ width, alignItems: 'center' }),
  pill: {
    width: theme.size.iconMd + theme.space.xxl,
    height: theme.size.iconMd + theme.space.sm,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.tabPill,
  },
}));
