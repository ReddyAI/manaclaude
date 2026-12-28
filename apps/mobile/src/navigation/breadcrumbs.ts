import { SIDEBAR_LINKS, TABS } from './tabs';

/**
 * The breadcrumb trail for screens opened from a tab, shown at desktop width
 * ("Transactions / Review"). Each screen names its label and the screen or
 * tab it opens from; the trail follows those links back to a tab, or to a
 * page the sidebar lists ("Shared costs / Person").
 */

export interface Crumb {
  label: string;
  /** Where the crumb leads; null for the current screen. */
  href: string | null;
  /** Set when the crumb is a tab, so it can go back to the tabs. */
  tab?: string;
}

interface PageDef {
  label: string;
  /** Another page's key, or `tab:<name>` for a tab. */
  parent: string;
}

/** Keyed by the route's segments joined with "/" (index files drop out). */
const PAGES: Readonly<Record<string, PageDef>> = {
  'transactions/review': { label: 'Review', parent: 'tab:transactions' },
  'transactions/receipts': { label: 'Receipts to attach', parent: 'tab:transactions' },
  'transactions/transfers': { label: 'Possible transfers', parent: 'tab:transactions' },
  'transactions/list': { label: 'Filtered', parent: 'tab:transactions' },
  'transactions/[id]': { label: 'Transaction', parent: 'tab:transactions' },
  orders: { label: 'Orders', parent: 'tab:transactions' },
  'orders/extension': { label: 'Chrome extension', parent: 'orders' },
  shared: { label: 'Shared costs', parent: 'tab:transactions' },
  'shared/[id]': { label: 'Person', parent: 'shared' },
  reports: { label: 'Cash flow', parent: 'tab:index' },
  'reports/category': { label: 'Category', parent: 'reports' },
  alerts: { label: 'Alerts', parent: 'tab:index' },
  insights: { label: 'Insights', parent: 'tab:index' },
  ask: { label: 'Ask AI', parent: 'tab:index' },
  'recurring/[id]': { label: 'Bill', parent: 'tab:recurring' },
  'recaps/month': { label: 'Month in review', parent: 'tab:budgets' },
  'recaps/weekly': { label: 'Weekly recap', parent: 'tab:budgets' },
  'recaps/year': { label: 'Year in review', parent: 'tab:budgets' },
  'networth/investments': { label: 'Investments', parent: 'tab:networth' },
  'networth/investments/[id]': { label: 'Position', parent: 'networth/investments' },
  'networth/investments/activity': {
    label: 'Trades and dividends',
    parent: 'networth/investments',
  },
  'networth/debts': { label: 'Cards and loans', parent: 'tab:networth' },
  planning: { label: 'Planning', parent: 'tab:accounts' },
  'accounts/[id]': { label: 'Account', parent: 'tab:accounts' },
  link: { label: 'Add account', parent: 'tab:accounts' },
  'link/[connector]': { label: 'Connect', parent: 'link' },
  import: { label: 'Import a statement', parent: 'tab:accounts' },
  vault: { label: 'Stored statements', parent: 'tab:accounts' },
  'vault/[id]': { label: 'Stored file', parent: 'vault' },
  passes: { label: 'Gift cards and passes', parent: 'tab:accounts' },
  'passes/[id]': { label: 'Pass', parent: 'passes' },
  history: { label: 'History sources', parent: 'tab:settings' },
  'history/reviews': { label: 'Bank reviews', parent: 'history' },
  'history/fetch': { label: 'Fetch a month', parent: 'history' },
  assistants: { label: 'Connect an assistant', parent: 'tab:settings' },
  activity: { label: 'Activity', parent: 'tab:settings' },
  status: { label: 'Status and updates', parent: 'tab:settings' },
  categories: { label: 'Categories', parent: 'tab:settings' },
  rules: { label: 'Rules', parent: 'tab:settings' },
  'rules/[id]': { label: 'Rule', parent: 'rules' },
};

/** What a page is called: a tab or any other. "" where it has no name. */
export function pageName(segments: readonly string[]): string {
  if (segments.length === 0) return '';
  if (segments[0] === '(tabs)')
    return TABS.find((t) => t.name === (segments[1] ?? 'index'))?.title ?? '';
  return PAGES[segments.filter((s) => s !== 'index').join('/')]?.label ?? '';
}

/** Every route with a trail, for tests. */
export const CRUMB_ROUTES: readonly string[] = Object.keys(PAGES);

const tabCrumb = (name: string): Crumb | null => {
  const tab = TABS.find((t) => t.name === name);
  if (!tab) return null;
  return { label: tab.title, href: tab.name === 'index' ? '/' : `/${tab.name}`, tab: tab.name };
};

/**
 * The trail for a route, from the sidebar's item to the screen itself (the last
 * crumb, with no link). Empty inside the tabs and for routes with no trail.
 */
export function crumbsFor(segments: readonly string[]): Crumb[] {
  if (segments.length === 0 || segments[0] === '(tabs)') return [];
  const key = segments.filter((s) => s !== 'index').join('/');
  const page = PAGES[key];
  if (!page) return [];
  const trail: Crumb[] = [{ label: page.label, href: null }];
  let parent = page.parent;
  // Bounded walk: a typo in PAGES can never loop forever.
  for (let depth = 0; depth < 8; depth += 1) {
    if (parent.startsWith('tab:')) {
      const crumb = tabCrumb(parent.slice('tab:'.length));
      if (crumb) trail.unshift(crumb);
      break;
    }
    const up = PAGES[parent];
    if (!up) break;
    trail.unshift({ label: up.label, href: `/${parent}` });
    if (SIDEBAR_LINKS.some((l) => l.id === parent)) break;
    parent = up.parent;
  }
  return trail;
}
