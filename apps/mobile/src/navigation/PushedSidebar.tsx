import { router, useSegments, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { haptic } from '../design/haptics';
import { breakpoints } from '../design/themes';
import { Sidebar } from './Sidebar';
import { linkFor, TABS, type SidebarLink, type TabDef } from './tabs';

/** Screens opened from a tab, by their first path part, and the tab they belong to. */
const HOME_TAB: Record<string, string> = {
  link: 'accounts',
  import: 'accounts',
  history: 'settings',
  assistants: 'settings',
  status: 'settings',
  activity: 'settings',
  categories: 'settings',
  rules: 'settings',
  passes: 'accounts',
  vault: 'accounts',
  orders: 'transactions',
  shared: 'transactions',
  recaps: 'budgets',
  reports: 'index',
  alerts: 'index',
  insights: 'index',
  ask: 'index',
};

/** The tab to mark for a screen outside the tabs, or null. */
export function tabFor(segments: readonly string[]): string | null {
  const first = segments[0];
  if (!first) return null;
  return TABS.find((t) => t.name === first)?.name ?? HOME_TAB[first] ?? null;
}

export const tabHref = (tab: TabDef): Href => (tab.name === 'index' ? '/' : `/${tab.name}`) as Href;

/** Back to the tabs (closing every screen opened from them), then to the chosen tab. */
export function goToTab(tab: TabDef): void {
  haptic('selection');
  if (router.canDismiss()) {
    router.dismissAll();
    router.navigate(tabHref(tab));
  } else router.replace(tabHref(tab));
}

/** Opens one of the sidebar's report screens on top of the tabs, closing any other one first. */
export function openSidebarLink(link: SidebarLink): void {
  haptic('selection');
  if (router.canDismiss()) router.dismissAll();
  router.navigate(link.href as Href);
}

/**
 * At desktop width, the sidebar beside a screen opened from a tab
 * (Investments, Import, Categories...). Inside the tabs the tab layout draws
 * its own, so this draws nothing there, and nothing on a phone.
 */
export function PushedSidebar({ action }: { action?: ReactNode }) {
  const segments = useSegments() as string[];
  const { width } = useWindowDimensions();
  if (width < breakpoints.md || segments.length === 0 || segments[0] === '(tabs)') return null;
  return (
    <Sidebar
      activeName={linkFor(segments) ?? tabFor(segments)}
      action={action}
      onSelect={goToTab}
      onOpenLink={openSidebarLink}
    />
  );
}
