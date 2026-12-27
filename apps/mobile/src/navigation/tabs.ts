import type { IconName } from '../design/components/Icon';

export interface TabDef {
  /** Route file name under src/app/(tabs)/. */
  name: string;
  title: string;
  icon: IconName;
  /** Shown in the phone's bottom bar. */
  bar: boolean;
  /** Built in the background, so that its first tap opens it at once. */
  preload?: boolean;
  /** The bottom-bar tab to mark while this one is open and has no place of its own there. */
  under?: string;
}

/**
 * The main screens. Phones show the five daily ones in the bottom bar, with
 * no "More" menu: Settings opens from the gear on every page, and Net worth from
 * the number at the top of Accounts. Wide screens list every one in the sidebar.
 */
export const TABS: readonly TabDef[] = [
  { name: 'index', title: 'Home', icon: 'home', bar: true },
  { name: 'transactions', title: 'Transactions', icon: 'list', bar: true, preload: true },
  { name: 'budgets', title: 'Budgets', icon: 'chart-pie', bar: true, preload: true },
  { name: 'recurring', title: 'Recurring', icon: 'calendar', bar: true, preload: true },
  { name: 'accounts', title: 'Accounts', icon: 'landmark', bar: true, preload: true },
  { name: 'networth', title: 'Net worth', icon: 'chart-line', bar: false, under: 'accounts' },
  {
    name: 'settings',
    title: 'Settings',
    icon: 'settings',
    bar: false,
    under: 'index',
    preload: true,
  },
];

export interface SidebarLink {
  id: string;
  title: string;
  icon: IconName;
  href: string;
}

/** Screens the sidebar lists that are opened from a tab on a phone. */
export const SIDEBAR_LINKS: readonly SidebarLink[] = [
  { id: 'reports', title: 'Cash flow', icon: 'arrow-left-right', href: '/reports' },
  {
    id: 'networth/investments',
    title: 'Investments',
    icon: 'trending-up',
    href: '/networth/investments',
  },
  { id: 'planning', title: 'Planning', icon: 'piggy-bank', href: '/planning' },
  { id: 'shared', title: 'Shared costs', icon: 'users', href: '/shared' },
];

/** The bottom-bar tab to mark for a tab route. */
export function barTabFor(name: string | undefined): string | undefined {
  const tab = TABS.find((t) => t.name === name);
  return tab?.bar ? tab.name : tab?.under;
}

/** The sidebar link a pushed screen is, or belongs to; null when it is under none. */
export function linkFor(segments: readonly string[]): string | null {
  const path = segments.filter((s) => s !== 'index').join('/');
  return SIDEBAR_LINKS.find((l) => path === l.id || path.startsWith(`${l.id}/`))?.id ?? null;
}
