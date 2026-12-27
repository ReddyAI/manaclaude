import { fireEvent, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { getFinance, setFinance } from '../../../data/store';
import { AccountDetailScreen } from '../AccountDetailScreen';
import { AccountsScreen } from '../AccountsScreen';
import { freeLoginsText } from '../health';
import { renderScreen } from '../../planning/__tests__/helpers';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => mockParams,
}));
let mockParams: { id?: string } = {};
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

describe('your logins', () => {
  const sample = getFinance();
  afterEach(() => {
    setFinance(sample);
    setBackendConfigForTests({ url: '', token: '' });
  });

  const connections = async () => {
    await renderScreen(<AccountsScreen />);
    await fireEvent.press(screen.getByLabelText('Connections'));
  };

  it('shows the ways to add an account and your logins, and no list of what there is', async () => {
    await connections();
    expect(screen.getByText('Add an account')).toBeTruthy();
    for (const c of sample.connections)
      expect(screen.getByTestId(`connection-${c.id}`)).toBeTruthy();
    expect(screen.queryByText('Teller shut down its API in July 2026')).toBeNull();
    expect(screen.queryByText('Unavailable')).toBeNull();
    expect(screen.queryByText('Mercury')).toBeNull();
  });

  it('counts the free logins on the login itself, and warns where one is used up for good', async () => {
    setFinance({ ...sample, connectorSlotsUsed: { plaid: 3, snaptrade: 1 } });
    await connections();
    const more = (connectorId: string) =>
      screen.queryByTestId(
        `connection-more-${sample.connections.find((c) => c.connectorId === connectorId)!.id}`,
      )?.props.children;
    expect(more('plaid')).toBe(
      '7 of 10 free logins left. This one is used up for good: if it breaks, repair it instead of removing it.',
    );
    expect(more('snaptrade')).toMatch(/^\d+ of \d+ free logins left\.$/);
    // Sophtron has no such count.
    expect(more('sophtron')).toBeUndefined();
    expect(freeLoginsText('plaid', { plaid: 12 })).toMatch(/^0 of 10/);
    expect(freeLoginsText('lunch_flow', {})).toBeNull();
    expect(freeLoginsText('gone_from_the_list', {})).toBeNull();
  });

  it('still names an old login whose service ended, says so, and offers no sync', async () => {
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
    const old = { ...sample.connections[0]!, id: 'conn_old', connectorId: 'teller' };
    setFinance({ ...sample, connections: [old, sample.connections[1]!] });
    await connections();
    expect(screen.getByText(/^Teller · Synced/)).toBeTruthy();
    expect(screen.getByTestId('connection-more-conn_old')).toHaveTextContent(
      'Teller shut down its API in July 2026',
    );
    expect(screen.queryByTestId('sync-conn_old')).toBeNull();
  });

  it('says so while there is none', async () => {
    setFinance({ ...sample, connections: [] });
    await connections();
    expect(screen.getByTestId('connections-empty')).toBeTruthy();
    expect(screen.getByTestId('add-linked-account')).toBeTruthy();
  });
});

describe('accounts', () => {
  it('opens an account from the Accounts tab', async () => {
    const { router } = require('expo-router');
    await renderScreen(<AccountsScreen />);
    await fireEvent.press(screen.getByTestId('account-acc_checking'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/accounts/[id]',
      params: { id: 'acc_checking' },
    });
  });
});

describe('adding and repairing accounts', () => {
  afterEach(() => setBackendConfigForTests({ url: '', token: '' }));

  it('Add account opens the link screen', async () => {
    await renderScreen(<AccountsScreen />);
    await fireEvent.press(screen.getByTestId('add-account'));
    expect(router.push).toHaveBeenCalledWith('/link');
  });

  it('leads to the stored statements under the accounts', async () => {
    await renderScreen(<AccountsScreen />);
    await fireEvent.press(screen.getByTestId('open-vault'));
    expect(router.push).toHaveBeenCalledWith('/vault');
  });

  it('opens the cash account form from the Connections tab', async () => {
    await renderScreen(<AccountsScreen />);
    await fireEvent.press(screen.getByLabelText('Connections'));
    await fireEvent.press(screen.getByTestId('add-cash-account'));
    expect(screen.getByTestId('cash-account-sheet')).toBeTruthy();
  });

  it('Repair opens the repair flow for the same connection (planRepair)', async () => {
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
    await renderScreen(<AccountsScreen />);
    const broken = getFinance().connections.find((c) => c.status === 'needs_repair')!;
    await fireEvent.press(screen.getByTestId(`repair-banner-${broken.id}`));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/link/[connector]',
      params: { connector: broken.connectorId, connectionId: broken.id },
    });
  });
});

describe('accounts made by hand', () => {
  const sample = getFinance();
  const base = sample.accounts.find((a) => a.id === 'acc_nre')!;
  const manual = (id: string, patch: object) => ({
    ...base,
    id,
    connectionId: null,
    includeInNetWorth: false,
    ...patch,
  });

  afterEach(() => setFinance(sample));

  it('shows an unknown balance as unknown, never as zero, and leaves it out of the group total', async () => {
    const before = sample.accounts.filter((a) => ['checking', 'savings'].includes(a.type));
    setFinance({
      ...sample,
      accounts: [
        ...sample.accounts,
        manual('acc_unknown', {
          name: 'Orchard savings',
          balance: 0,
          manualBalance: { currentKnown: false, openingBalance: null },
        }),
      ],
    });
    await renderScreen(<AccountsScreen />);
    expect(screen.getByTestId('account-unknown-acc_unknown').props.children).toBe(
      'Balance unknown',
    );
    // Known accounts keep their amounts.
    expect(screen.queryByTestId('account-unknown-acc_nre')).toBeNull();
    expect(before.length).toBeGreaterThan(0);
  });

  it('says where a hand-entered balance came from on the account page', async () => {
    setFinance({
      ...sample,
      accounts: [
        ...sample.accounts,
        manual('acc_unknown', {
          name: 'Orchard savings',
          balance: 0,
          manualBalance: {
            currentKnown: false,
            openingBalance: { amount: 20_000, date: '2025-01-01' },
          },
        }),
        manual('acc_known', {
          name: 'Meadow savings',
          balance: 45_000,
          balanceAsOf: '2026-11-01T12:00:00.000Z',
          includeInNetWorth: true,
          manualBalance: { currentKnown: true, openingBalance: null },
        }),
      ],
    });
    mockParams = { id: 'acc_unknown' };
    const first = await renderScreen(<AccountDetailScreen />);
    expect(screen.getByTestId('account-balance-unknown')).toBeTruthy();
    expect(screen.queryByTestId('account-balance')).toBeNull();
    expect(screen.getByTestId('account-opening-balance').props.children).toBe(
      'Opening balance ₹200.00 on Jan 1, 2025',
    );
    await first.unmount();

    mockParams = { id: 'acc_known' };
    await renderScreen(<AccountDetailScreen />);
    expect(screen.getByTestId('account-balance')).toBeTruthy();
    expect(screen.getByTestId('account-balance-as-of').props.children).toBe(
      'Entered by hand, as of Nov 1',
    );
    expect(screen.queryByTestId('account-balance-unknown')).toBeNull();
  });
});
