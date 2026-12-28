import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { requireOptionalNativeModule } from 'expo';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { fakeBackend, json, settle } from '../../../data/backend/__tests__/helpers';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { updateSettings } from '../../../data/settingsStore';
import { setFinance } from '../../../data/store';
import { controlAt, type PageNode } from '../../../design/reach';
import { goTo } from '../../../navigation/navigate';
import { SETTINGS_PAGES, type SettingsPage } from '../../../navigation/settingsPages';
import { aiStatusStore } from '../../ask/aiStatus';
import { placeNamed } from '../../assistant/places';
import { loadLock, resetLockForTests } from '../../lock/lock';
import { aiModelStores } from '../ai/aiApi';
import { distance, FINDABLE, searchSettings } from '../find/search';
import { SETTING_IDS, settingOf } from '../find/settingsIndex';
import { SettingsScreen } from '../SettingsScreen';

/** The search in Settings: what it finds, where a tap leads, and that nothing is missing in it. */

let mockWidth = 412;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  // eslint-disable-next-line no-restricted-syntax -- a window, not a style
  default: () => ({ width: mockWidth, height: 900, scale: 1, fontScale: 1 }),
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
}));
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: jest.fn(() => null),
}));
const mockLock = JSON.stringify({
  salt: 's',
  scrambled: 'x',
  digits: 4,
  finger: true,
  after: 0,
  wrong: 0,
  wait: 0,
  until: 0,
});
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => mockLock),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const names = (typed: string) => searchSettings(typed).map((f) => f.name);

describe('what the search finds', () => {
  it('knows other words for a setting', () => {
    expect(names('AI Bot')).toEqual(expect.arrayContaining(['Connect an assistant', 'AI']));
    expect(names('dollar')).toContain('Display currency');
    expect(names('rupees')).toContain('Display currency');
    expect(names('exchange rates')).toContain('Exchange rate');
    expect(names('dark mode')).toContain('Light or dark');
    expect(names('passcode')).toEqual(expect.arrayContaining(['Lock Passbook', 'Fingerprint']));
    expect(names('backup')).toContain('Everything in one file');
    expect(names('haptics')).toContain('Vibrations');
    expect(names('chatgpt')).toContain('Which AI');
    expect(names('2fa')).toEqual(expect.arrayContaining(['Two-step sign-in', 'Backup codes']));
    expect(names('lost phone')).toContain('Devices');
  });

  it('forgives typing mistakes, more of them in longer words', () => {
    expect(names('fingerprnt')).toEqual(expect.arrayContaining(['Fingerprint', 'Lock Passbook']));
    expect(names('curency')).toContain('Display currency');
    expect(names('vibartoins')).toContain('Vibrations');
    expect(names('teh lokc')).toEqual([]);
    expect(names('lokc')).toContain('Lock Passbook');
    // Two or three letters have to be right.
    expect(names('pni')).toEqual([]);
  });

  it('finds what Settings only links to', () => {
    for (const name of ['Categories', 'Rules', 'Tags', 'Status and updates', 'History sources'])
      expect(names(name.toUpperCase())[0]).toBe(name);
    // The way to retirement is the search and the row under Accounts, no setting of its own.
    expect(searchSettings('retirement').map((f) => f.path)[0]).toBe('/planning');
    expect(names('retirement assumptions')).toEqual(['Planning']);
    expect(names('budgets')[0]).toBe('Budgets');
    expect(placeNamed('budgets')?.path).toBe('/budgets');
  });

  it('finds the record of changes, and all that Status shows', () => {
    for (const typed of ['activity', 'record', 'who changed', 'changes', 'change history'])
      expect({ typed, found: names(typed) }).toEqual({
        typed,
        found: expect.arrayContaining(['Activity']),
      });
    expect(names('activity')[0]).toBe('Activity');
    for (const typed of ['problems', 'crash', 'crash reports', 'error'])
      expect({ typed, found: names(typed)[0] }).toEqual({ typed, found: 'Status and updates' });
    for (const typed of ['version', 'night jobs'])
      expect(names(typed)).toContain('Status and updates');
    // A backup is made there by itself. The others are ways to keep a copy, and codes.
    expect(names('backup').slice(0, 4)).toEqual(
      expect.arrayContaining(['Backup codes', 'Export your data', 'Status and updates']),
    );
    expect(placeNamed('crash reports')?.path).toBe('/status');
  });

  it('puts the best fit first', () => {
    // The name begins with it, holds it, goes by another word, and is a slip away from it.
    const found = names('lock');
    expect(found[0]).toBe('Lock');
    expect(found.indexOf('Lock Passbook')).toBeLessThan(found.indexOf('Fingerprint'));
    expect(names('spending')[0]).toMatch(/spending/);
    expect(names('card')[0]).toBe('Cards on Home');
  });

  it('needs every word to fit, but not the small ones', () => {
    expect(names('how do I change the currency')).toContain('Display currency');
    expect(names('currency fingerprint')).not.toContain('Vibrations');
    expect(names('xylophone')).toEqual([]);
    expect(names('  ')).toEqual([]);
  });

  it('counts two swapped letters as one mistake', () => {
    expect(distance('lock', 'lokc')).toBe(1);
    expect(distance('theme', 'them')).toBe(1);
    expect(distance('rate', 'date')).toBe(1);
    expect(distance('a', 'budget')).toBe(6);
  });
});

it('gives the assistant the same names', () => {
  expect(placeNamed('fingerprint')?.path).toBe('/settings/lock');
  expect(placeNamed('the display currency setting')).toBeUndefined();
  expect(placeNamed('display currency')?.path).toBe('/settings/display');
});

const type = (text: string) => fireEvent.changeText(screen.getByTestId('settings-search'), text);

describe('the search field', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWidth = 412;
  });

  it('opens the page of what you tap, and shows where on it', async () => {
    const list = await render(<SettingsScreen />);
    await type('roll over');
    expect(screen.queryByTestId('settings-display')).toBeNull();
    await fireEvent.press(screen.getByTestId('settings-found-rollover'));
    expect(goTo).toHaveBeenCalledWith('/settings/budgets');
    await list.unmount();
    await render(<SettingsScreen page="budgets" />);
    expect(screen.queryByTestId('setting-tint')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('setting-tint')).toBeTruthy());
    expect(screen.getByTestId('spot-rollover')).toContainElement(
      screen.getByTestId('setting-tint'),
    );
  });

  it('shows what a setting depends on while it is not there itself', async () => {
    await act(() => updateSettings({ ...DEFAULT_SETTINGS, look: 'warm' }));
    const list = await render(<SettingsScreen />);
    await type('teal');
    await fireEvent.press(screen.getByTestId('settings-found-palette'));
    await list.unmount();
    await render(<SettingsScreen page="appearance" />);
    await waitFor(() => expect(screen.getByTestId('setting-tint')).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByTestId('spot-look')).toContainElement(screen.getByTestId('setting-tint'));
    await act(() => updateSettings({ ...DEFAULT_SETTINGS }));
  });

  it('says so when nothing fits, and clears', async () => {
    await render(<SettingsScreen />);
    await type('xylophone');
    expect(screen.getByTestId('settings-search-none')).toHaveTextContent(/"xylophone"/);
    await fireEvent.press(screen.getByTestId('settings-search-clear'));
    expect(screen.getByTestId('settings-display')).toBeTruthy();
  });

  it('opens it beside the list on a wide screen', async () => {
    mockWidth = 1280;
    await render(<SettingsScreen />);
    await type('pending');
    await fireEvent.press(screen.getByTestId('settings-found-pending'));
    expect(goTo).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: 'Include pending transactions' })).toBeTruthy();
    // What was found stays, to try the next one.
    expect(screen.getByTestId('settings-found-pending')).toBeTruthy();
  });

  it('opens another screen for what is not in Settings itself', async () => {
    await render(<SettingsScreen />);
    await type('tags');
    await fireEvent.press(screen.getByTestId('settings-found-tags'));
    expect(goTo).toHaveBeenCalledWith('/categories');
  });
});

describe('every setting is in the index', () => {
  const seen = new Set<string>();
  let backend: ReturnType<typeof fakeBackend>;

  beforeAll(async () => {
    mockWidth = 412;
    jest.mocked(requireOptionalNativeModule).mockReturnValue({
      // The lock's module and the vibrations' in one.
      awayFor: () => 0,
      upFor: () => 1,
      uncover: async () => {},
      guard: async () => {},
      abilities: () => ({ clicks: true, strokes: true, pulses: true }),
    });
    setFinance(createSampleData());
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
    aiStatusStore.reset();
    for (const store of Object.values(aiModelStores)) store.reset();
    backend = fakeBackend({
      'GET /v1/ai/status': () =>
        json(200, {
          enabled: true,
          provider: 'anthropic',
          configured: { workers_ai: true, anthropic: true, openai: true, chatgpt_plan: true },
          keys: { anthropic: 'app', openai: 'app' },
          plan: null,
          workersAiCallsToday: 0,
          workersAiDailyLimit: 300,
        }),
      'GET /v1/two-step': () =>
        json(200, {
          on: true,
          since: '2026-12-27T15:00:00.000Z',
          backupCodesLeft: 10,
          devices: [
            {
              id: 'dev_invented',
              name: 'Chrome on Windows',
              connectedAt: '2026-12-27T15:00:00.000Z',
              lastUsedAt: '2026-12-27T15:00:00.000Z',
              current: false,
            },
          ],
        }),
      'GET /v1/ai/models': () =>
        json(200, {
          provider: 'anthropic',
          usual: 'm',
          models: [{ id: 'm', name: 'Invented', thinking: ['low', 'high'] }],
        }),
    });
    await loadLock();
  });
  afterAll(() => {
    backend.restore();
    resetLockForTests();
    setBackendConfigForTests({ url: '', token: '' });
    jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  });

  /** Gives the first of its controls that no setting in the index stands for. */
  const strays = (): string[] => {
    const found: string[] = [];
    const walk = (node: PageNode, inside: boolean) => {
      const id = (node as { props?: { testID?: string } }).props?.testID;
      const spot = id?.startsWith('spot-') ? id.slice('spot-'.length) : undefined;
      const known = spot !== undefined && (SETTING_IDS as string[]).includes(spot);
      if (known) seen.add(spot);
      const control = controlAt(node);
      if (control && !inside && !known && control.id !== 'back-action')
        found.push(control.id ?? control.label ?? 'something without a name');
      for (const child of Array.from(node.children ?? []))
        if (typeof child !== 'string') walk(child, inside || known);
    };
    walk(screen.root as unknown as PageNode, false);
    return found;
  };

  it.each(Object.keys(SETTINGS_PAGES) as SettingsPage[])('on the page %s', async (page) => {
    for (const aiProvider of page === 'ai'
      ? (['anthropic', 'openai'] as const)
      : (['workers_ai'] as const)) {
      await act(() =>
        updateSettings({
          ...DEFAULT_SETTINGS,
          aiProvider,
          // Something to go back from.
          moneyPolicies: { ...DEFAULT_SETTINGS.moneyPolicies, transfers: 'count' },
        }),
      );
      const { unmount } = await render(<SettingsScreen page={page} />);
      await act(() => settle(30));
      expect(strays()).toEqual([]);
      await unmount();
    }
  });

  it('and so is every other screen the list leads to', async () => {
    await render(<SettingsScreen />);
    await act(() => settle(30));
    jest.mocked(goTo).mockClear();
    for (const row of screen.getAllByTestId(/^settings-[a-z-]+$/)) await fireEvent.press(row);
    const paths = jest.mocked(goTo).mock.calls.map(([path]) => path as string);
    expect(paths).toEqual(expect.arrayContaining(['/activity', '/status', '/categories']));
    expect(paths.filter((path) => !FINDABLE.some((f) => f.path === path))).toEqual([]);
  });

  it('and everything in the index is on a page', () => {
    expect(SETTING_IDS.filter((id) => !seen.has(id))).toEqual([]);
    for (const id of SETTING_IDS) expect(settingOf(id).name).not.toBe('');
  });
});
