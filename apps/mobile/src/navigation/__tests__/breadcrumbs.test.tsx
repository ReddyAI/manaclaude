import { existsSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { CRUMB_ROUTES, crumbsFor, pageName } from '../breadcrumbs';
import { Breadcrumbs } from '../Breadcrumbs';
import { tabFor } from '../PushedSidebar';
import { linkFor, SIDEBAR_LINKS, TABS } from '../tabs';

let mockSegments: string[] = [];
let mockWidth = 1280;
jest.mock('expo-router', () => ({
  router: {
    canDismiss: jest.fn(() => true),
    dismissAll: jest.fn(),
    dismissTo: jest.fn(),
    navigate: jest.fn(),
    replace: jest.fn(),
  },
  useSegments: () => mockSegments,
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 800, scale: 1, fontScale: 1 }),
}));
jest.mock('../../design/haptics', () => ({
  ...jest.requireActual('../../design/haptics'),
  haptic: jest.fn(),
}));

const mocked = router as unknown as Record<'dismissAll' | 'dismissTo' | 'navigate', jest.Mock>;
const labels = (segments: string[]) => crumbsFor(segments).map((c) => c.label);

describe('breadcrumb trails', () => {
  it('lead from the tab to the screen', () => {
    expect(labels(['transactions', 'review'])).toEqual(['Transactions', 'Review']);
    expect(labels(['reports'])).toEqual(['Home', 'Cash flow']);
    expect(labels(['passes', '[id]'])).toEqual(['Accounts', 'Gift cards and passes', 'Pass']);
    expect(labels(['vault', '[id]'])).toEqual(['Accounts', 'Stored statements', 'Stored file']);
    expect(labels(['orders'])).toEqual(['Transactions', 'Orders']);
    expect(labels(['orders', 'extension'])).toEqual(['Transactions', 'Orders', 'Chrome extension']);
    expect(labels(['planning'])).toEqual(['Accounts', 'Planning']);
    expect(labels(['history', 'reviews'])).toEqual(['Settings', 'History sources', 'Bank reviews']);
  });

  it('start at a page the sidebar lists', () => {
    expect(labels(['reports', 'category'])).toEqual(['Cash flow', 'Category']);
    expect(labels(['shared', '[id]'])).toEqual(['Shared costs', 'Person']);
    expect(labels(['networth', 'investments', '[id]'])).toEqual(['Investments', 'Position']);
    expect(labels(['networth', 'debts'])).toEqual(['Net worth', 'Cards and loans']);
  });

  it('link every part but the last', () => {
    expect(crumbsFor(['passes', '[id]'])).toEqual([
      { label: 'Accounts', href: '/accounts', tab: 'accounts' },
      { label: 'Gift cards and passes', href: '/passes' },
      { label: 'Pass', href: null },
    ]);
    expect(crumbsFor(['alerts'])[0]).toEqual({ label: 'Home', href: '/', tab: 'index' });
  });

  it('are empty inside the tabs and for unknown routes', () => {
    expect(crumbsFor([])).toEqual([]);
    expect(crumbsFor(['(tabs)'])).toEqual([]);
    expect(crumbsFor(['(tabs)', 'transactions'])).toEqual([]);
    expect(crumbsFor(['+not-found'])).toEqual([]);
  });

  it('end in the sidebar, through screens that have an address of their own', () => {
    const listed = new Set([...TABS, ...SIDEBAR_LINKS].map((t) => t.title));
    for (const route of CRUMB_ROUTES) {
      const trail = crumbsFor(route.split('/'));
      expect(trail.length).toBeGreaterThanOrEqual(2);
      expect(listed.has(trail[0]!.label)).toBe(true);
      for (const c of trail.slice(1, -1)) expect(c.href).not.toMatch(/\[/);
    }
  });

  it('start at the item the sidebar marks', () => {
    for (const route of CRUMB_ROUTES) {
      // A page the sidebar lists shows no trail.
      if (SIDEBAR_LINKS.some((l) => l.id === route)) continue;
      const segments = route.split('/');
      const marked = linkFor(segments) ?? tabFor(segments);
      const first = crumbsFor(segments)[0]!;
      expect([route, first.tab ?? first.href?.slice(1)]).toEqual([route, marked]);
    }
  });

  it('name only routes that exist', () => {
    const app = join(__dirname, '..', '..', 'app');
    for (const route of CRUMB_ROUTES) {
      const file = join(app, `${route}.tsx`);
      const index = join(app, route, 'index.tsx');
      expect([route, existsSync(file) || existsSync(index)]).toEqual([route, true]);
    }
  });

  // At desktop width the trail is the only way back on the page itself.
  it('name every screen outside the tabs', () => {
    const app = join(__dirname, '..', '..', 'app');
    const routes = (readdirSync(app, { recursive: true }) as string[])
      .map((file) => file.replaceAll(sep, '/'))
      .filter((file) => /^(?!\(tabs\)).*\.tsx$/.test(file) && !/(^|\/)[_+]/.test(file))
      .map((file) => file.replace(/(\/index)?\.tsx$/, ''))
      // Its list stands beside it there.
      .filter((route) => route !== 'settings/[page]');
    expect(routes.length).toBeGreaterThan(30);
    expect(routes.filter((r) => !CRUMB_ROUTES.includes(r))).toEqual([]);
  });
});

describe('the breadcrumb bar', () => {
  let restoreOs: (() => void) | null = null;
  beforeEach(() => {
    jest.clearAllMocks();
    mockSegments = ['passes', '[id]'];
    mockWidth = 1280;
    const replaced = jest.replaceProperty(Platform, 'OS', 'web');
    restoreOs = () => replaced.restore();
  });
  afterEach(() => restoreOs?.());

  it('goes back to a tab or an earlier screen', async () => {
    await render(<Breadcrumbs />);
    expect(screen.getByTestId('breadcrumbs')).toBeTruthy();
    expect(screen.getByTestId('crumb-2').props.children).toBe('Pass');
    await fireEvent.press(screen.getByLabelText('Gift cards and passes'));
    expect(mocked.dismissTo).toHaveBeenCalledWith('/passes');
    await fireEvent.press(screen.getByLabelText('Accounts'));
    expect(mocked.dismissAll).toHaveBeenCalledTimes(1);
    expect(mocked.navigate).toHaveBeenCalledWith('/accounts');
  });

  it('shows nothing on a phone, in the tabs or off the web', async () => {
    mockWidth = 400;
    const phone = await render(<Breadcrumbs />);
    expect(screen.queryByTestId('breadcrumbs')).toBeNull();
    await phone.unmount();

    mockWidth = 1280;
    mockSegments = ['(tabs)', 'transactions'];
    const tabs = await render(<Breadcrumbs />);
    expect(screen.queryByTestId('breadcrumbs')).toBeNull();
    await tabs.unmount();

    // The sidebar lists Investments, so it needs no trail; a page under Cash flow does.
    mockSegments = ['networth', 'investments'];
    const listed = await render(<Breadcrumbs />);
    expect(screen.queryByTestId('breadcrumbs')).toBeNull();
    await listed.unmount();
    mockSegments = ['reports', 'category'];
    const under = await render(<Breadcrumbs />);
    expect(screen.getByTestId('breadcrumbs')).toBeTruthy();
    await under.unmount();

    restoreOs?.();
    restoreOs = null;
    mockSegments = ['passes'];
    await render(<Breadcrumbs />);
    expect(screen.queryByTestId('breadcrumbs')).toBeNull();
  });
});

it('knows what every page is called, for the frame counter', () => {
  expect(pageName(['(tabs)'])).toBe('Home');
  expect(pageName(['(tabs)', 'transactions'])).toBe('Transactions');
  expect(pageName(['planning', 'index'])).toBe('Planning');
  expect(pageName(['nowhere'])).toBe('');
  expect(pageName([])).toBe('');
});
