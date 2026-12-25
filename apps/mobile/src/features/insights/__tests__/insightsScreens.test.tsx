import { act, fireEvent, screen, within } from '@testing-library/react-native';
import '@shopify/flash-list/jestSetup';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json } from '../../../data/backend/__tests__/helpers';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { resetBackendForTests } from '../../../data/backend/sync';
import { getFinance, updateFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { AccountDetailScreen } from '../../accounts/AccountDetailScreen';
import { DashboardScreen } from '../../dashboard/DashboardScreen';
import { renderScreen } from '../../planning/__tests__/helpers';
import { resetPassesForTests } from '../../passes/passesStore';
import { resetFinance } from '../../transactions/__tests__/helpers';
import { goLive } from '../../transactions/__tests__/live';
import { InsightsScreen } from '../InsightsScreen';

const mockParams = { id: 'acc_checking' };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goReplace: jest.fn(),
  goBack: jest.fn(),
}));

/** Checking is overdrawn, so there is always one thing to say. */
const overdraw = () =>
  updateFinance((d) => ({
    ...d,
    accounts: d.accounts.map((a) => (a.id === 'acc_checking' ? { ...a, balance: -1_250 } : a)),
  }));
const ID = 'overdrawn:acc_checking:2026-11';

beforeEach(async () => {
  resetFinance();
  await act(() =>
    updateSettings({
      ...DEFAULT_SETTINGS,
      dismissedInsights: undefined,
      lowBalances: undefined,
      homeCards: undefined,
    }),
  );
  await act(overdraw);
  jest.mocked(goTo).mockClear();
});

it('Home shows the first ones, opens what they are about and puts them away', async () => {
  await renderScreen(<DashboardScreen />);
  const card = within(screen.getByTestId('home-insights'));
  const name = getFinance().accounts.find((a) => a.id === 'acc_checking')!.name;
  expect(card.getByText(`${name} is overdrawn`)).toBeTruthy();
  expect(card.getByText('By $12.50. Many banks charge a fee for it.')).toBeTruthy();

  await fireEvent.press(card.getByTestId(`insight-${ID}`));
  expect(goTo).toHaveBeenLastCalledWith('/accounts/acc_checking');
  await fireEvent.press(screen.getByTestId('home-insights-all'));
  expect(goTo).toHaveBeenLastCalledWith('/insights');

  await fireEvent.press(screen.getByTestId(`insight-away-${ID}`));
  expect(getSettings().dismissedInsights).toEqual([ID]);
  expect(screen.queryByTestId(`insight-${ID}`)).toBeNull();
});

it('the page lists all of them, and brings one back', async () => {
  await renderScreen(<InsightsScreen />);
  expect(screen.queryByTestId('insights-away-toggle')).toBeNull();
  await fireEvent.press(screen.getByTestId(`insight-away-${ID}`));
  expect(screen.queryByTestId(`insight-${ID}`)).toBeNull();
  await fireEvent.press(screen.getByTestId('insights-away-toggle'));
  await fireEvent.press(screen.getByTestId(`insight-back-${ID}`));
  expect(getSettings().dismissedInsights).toEqual([]);
  expect(within(screen.getByTestId('insights-list')).getByTestId(`insight-${ID}`)).toBeTruthy();
});

it('says so when an account holds less than you set, on its page and here', async () => {
  await act(() =>
    updateFinance((d) => ({
      ...d,
      accounts: d.accounts.map((a) => (a.id === 'acc_checking' ? { ...a, balance: 15_000 } : a)),
    })),
  );
  await renderScreen(<AccountDetailScreen />);
  await fireEvent.press(screen.getByTestId('account-low-balance'));
  await fireEvent.changeText(screen.getByTestId('low-balance-input'), 'lots');
  expect(screen.getByText('Enter an amount like 200 or 199.50')).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('low-balance-input'), '200');
  await fireEvent.press(screen.getByTestId('low-balance-save'));
  expect(getSettings().lowBalances).toEqual({ acc_checking: 20_000 });
  expect(screen.getByText('Low under $200')).toBeTruthy();
  await screen.unmount();

  await renderScreen(<InsightsScreen />);
  expect(screen.getByText('You asked to be told under $200.')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('low-balance-acc_checking'));
  expect(screen.getByTestId('low-balance-input').props.value).toBe('200');
  await fireEvent.press(screen.getByTestId('low-balance-off'));
  expect(getSettings().lowBalances).toEqual({});
  expect(screen.queryByText('You asked to be told under $200.')).toBeNull();
});

it('adds gift cards about to run out once the backend has listed them', async () => {
  const pass = {
    id: 'p1',
    kind: 'gift_card',
    name: 'Corner Books',
    merchant: null,
    currency: 'USD',
    startingBalance: 2_500,
    entries: [],
    code: null,
    codeFormat: 'none',
    expiresOn: '2026-11-20',
    notes: null,
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
  await goLive(getFinance(), { 'GET /v1/passes': () => json(200, { passes: [pass] }) });
  await renderScreen(<InsightsScreen />);
  expect(await screen.findByText('Corner Books runs out on Nov 20')).toBeTruthy();
  expect(screen.getByText('$25.00 is left on it.')).toBeTruthy();
  await screen.unmount();
  resetPassesForTests();
  setBackendConfigForTests({ url: '', token: '' });
  resetBackendForTests();
});
