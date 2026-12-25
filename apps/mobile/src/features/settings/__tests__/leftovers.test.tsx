import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { DEFAULT_SETTINGS } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend } from '../../../data/backend/__tests__/helpers';
import { updateSettings } from '../../../data/settingsStore';
import { setFinance } from '../../../data/store';
import { CurrencyChip } from '../../currency/CurrencyChip';
import { manualAccountsSupported } from '../../import/importApi';
import { NewAccountForm } from '../../import/NewAccountForm';
import { NetWorthScreen } from '../../networth/NetWorthScreen';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

/** Leftovers from the November screen audit. All data is invented. */

const inRoot = (ui: ReactElement) => <GestureHandlerRootView>{ui}</GestureHandlerRootView>;
const sample = createSampleData({ today: '2026-11-05', now: new Date('2026-11-05T12:00:00Z') });

beforeEach(async () => {
  await act(() => {
    setFinance(sample);
    updateSettings({ ...DEFAULT_SETTINGS });
  });
});
afterEach(() => setBackendConfigForTests({ url: '', token: '' }));

describe('audit leftovers', () => {
  it('a screen reader opens the exchange-rate sheet with an action instead of a long press', async () => {
    await render(inRoot(<CurrencyChip />));
    const chip = screen.getByTestId('currency-chip');
    expect(chip.props.accessibilityActions).toEqual([
      { name: 'longpress', label: 'Show the exchange rate' },
    ]);
    await fireEvent(chip, 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
    expect(screen.getByTestId('rate-sheet')).toBeTruthy();
  });

  it('Net worth with no history says so instead of an empty chart', async () => {
    await act(() => setFinance({ ...sample, balanceHistory: [] }));
    await render(inRoot(<NetWorthScreen />));
    expect(screen.queryByTestId('networth-chart')).toBeNull();
    expect(screen.getByTestId('networth-chart-empty')).toHaveTextContent(/^No history yet/);
  });

  it('the new-account form says what to fix only once something is filled in', async () => {
    await render(
      inRoot(
        <NewAccountForm
          currencies={['USD', 'INR']}
          busy={false}
          onCreate={() => {}}
          onCancel={() => {}}
        />,
      ),
    );
    expect(screen.queryByTestId('new-account-problem')).toBeNull();
    expect(screen.getByTestId('new-account-create').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('new-account-name'), 'Invented NRE');
    expect(screen.getByTestId('new-account-problem')).toBeTruthy();
  });

  it('offers a new bank account whenever a backend is set up, without asking it first', async () => {
    const backend = fakeBackend({});
    try {
      expect(await manualAccountsSupported()).toBe(false);
      setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
      expect(await manualAccountsSupported()).toBe(true);
      expect(backend.calls).toEqual([]);
    } finally {
      backend.restore();
    }
  });
});
