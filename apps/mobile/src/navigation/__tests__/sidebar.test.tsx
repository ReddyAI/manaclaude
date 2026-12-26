import { render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { goToTab, openSidebarLink, PushedSidebar, tabFor } from '../PushedSidebar';
import { linkFor, SIDEBAR_LINKS, TABS } from '../tabs';

let mockSegments: string[] = [];
let mockWidth = 1280;
jest.mock('expo-router', () => ({
  router: {
    canDismiss: jest.fn(() => true),
    dismissAll: jest.fn(),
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

const tab = (name: string) => TABS.find((t) => t.name === name)!;
const mocked = router as unknown as Record<
  'canDismiss' | 'dismissAll' | 'navigate' | 'replace',
  jest.Mock
>;

beforeEach(() => {
  jest.clearAllMocks();
  mockSegments = [];
  mockWidth = 1280;
});

describe('sidebar beside screens opened from a tab', () => {
  it('marks the tab a screen belongs to', () => {
    expect(tabFor(['networth', 'investments'])).toBe('networth');
    expect(tabFor(['transactions', '[id]'])).toBe('transactions');
    expect(tabFor(['link'])).toBe('accounts');
    expect(tabFor(['history', 'reviews'])).toBe('settings');
    expect(tabFor(['ask'])).toBe('index');
    expect(tabFor(['+not-found'])).toBeNull();
    expect(tabFor([])).toBeNull();
  });

  it('closes the opened screens, then goes to the tab', () => {
    goToTab(tab('budgets'));
    expect(mocked.dismissAll).toHaveBeenCalledTimes(1);
    expect(mocked.navigate).toHaveBeenCalledWith('/budgets');
    goToTab(tab('index'));
    expect(mocked.navigate).toHaveBeenLastCalledWith('/');
  });

  it('opens a report in place of the screen that was open', () => {
    openSidebarLink(SIDEBAR_LINKS.find((l) => l.id === 'reports')!);
    expect(mocked.dismissAll).toHaveBeenCalledTimes(1);
    expect(mocked.navigate).toHaveBeenCalledWith('/reports');
  });

  it('marks a report for the screens under it', () => {
    expect(linkFor(['reports', 'transactions'])).toBe('reports');
    expect(linkFor(['networth', 'investments'])).toBe('networth/investments');
    expect(linkFor(['transactions', 'review'])).toBeNull();
  });

  it('replaces a screen opened by its address, which has nothing under it', () => {
    mocked.canDismiss.mockReturnValueOnce(false);
    goToTab(tab('accounts'));
    expect(mocked.dismissAll).not.toHaveBeenCalled();
    expect(mocked.replace).toHaveBeenCalledWith('/accounts');
  });

  it('shows only at desktop width and outside the tabs', async () => {
    mockSegments = ['networth', 'investments'];
    const pushed = await render(<PushedSidebar />);
    const selected = (id: string) => screen.getByTestId(id).props.accessibilityState.selected;
    // Investments has its own place in the sidebar, so that is what gets marked.
    expect(selected('link-networth/investments')).toBe(true);
    expect(selected('tab-networth')).toBe(false);
    expect(selected('tab-budgets')).toBe(false);
    await pushed.unmount();

    mockSegments = ['link'];
    const link = await render(<PushedSidebar />);
    expect(selected('tab-accounts')).toBe(true);
    expect(selected('link-reports')).toBe(false);
    await link.unmount();

    mockSegments = ['(tabs)', 'budgets'];
    await render(<PushedSidebar />);
    expect(screen.queryByTestId('tab-budgets')).toBeNull();

    mockSegments = ['networth', 'investments'];
    mockWidth = 390;
    await render(<PushedSidebar />);
    expect(screen.queryByTestId('tab-budgets')).toBeNull();
  });
});
