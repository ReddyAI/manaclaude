import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { FinanceDataset, Pass } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { currentNetWorth, netWorthHistory } from '../../../data/metrics';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { getSettings } from '../../../data/settingsStore';
import { goLive } from '../../transactions/__tests__/live';
import { renderScreen } from '../../planning/__tests__/helpers';
import { NetWorthScreen } from '../../networth/NetWorthScreen';
import { PassesScreen } from '../PassesScreen';
import { resetPassesForTests } from '../passesStore';
import { withGiftCards } from '../worth';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
}));

/** Gift cards counted in net worth when you ask for it. Invented cards only. */

const TODAY = '2026-11-05';
const card = (patch: Partial<Pass> = {}): Pass => ({
  id: 'pass_books',
  kind: 'gift_card',
  name: 'Invented bookshop card',
  merchant: null,
  currency: 'USD',
  startingBalance: 10_000,
  entries: [{ id: 'e1', date: '2026-10-20', amount: -2_500, note: null }],
  code: null,
  codeFormat: 'none',
  expiresOn: null,
  notes: null,
  archived: false,
  createdAt: '2026-10-01T09:00:00.000Z',
  updatedAt: '2026-10-20T09:00:00.000Z',
  ...patch,
});
const rupees = card({ id: 'pass_rupees', currency: 'INR', startingBalance: 500_000, entries: [] });

describe('net worth with gift cards', () => {
  const data = createSampleData({ today: TODAY });

  it('adds what is left now, and what was left on each day of the history', () => {
    const with1 = withGiftCards(data, [card()], TODAY);
    const before = currentNetWorth(data, 'USD');
    expect(currentNetWorth(with1, 'USD')).toMatchObject({
      netWorth: before.netWorth + 7_500,
      liabilities: before.liabilities,
    });
    const plain = netWorthHistory(data, 'USD');
    netWorthHistory(with1, 'USD').forEach((p, i) => {
      const left = p.date < '2026-09-30' ? 0 : p.date < '2026-10-20' ? 10_000 : 7_500;
      expect([p.date, p.value - plain[i]!.value]).toEqual([p.date, left]);
    });
    // The accounts themselves stay as they are.
    expect(data.accounts.some((a) => a.id.startsWith('gift_cards'))).toBe(false);
    expect(withGiftCards(data, [], TODAY).accounts).toHaveLength(data.accounts.length);
  });

  it('names a currency there is no exchange rate for', () => {
    const odd = withGiftCards(data, [card({ currency: 'CHF' })], TODAY);
    expect(currentNetWorth(odd, 'USD').noRate.map((a) => a.name)).toEqual(['Gift cards (CHF)']);
  });
});

describe('the switch on the page of gift cards', () => {
  let live: Awaited<ReturnType<typeof goLive>>;
  const data: FinanceDataset = createSampleData({ today: TODAY });
  beforeEach(async () => {
    resetPassesForTests();
    live = await goLive(data, {
      'GET /v1/passes': () => json(200, { passes: [card(), rupees] }),
      'PUT /v1/settings': () => json(200, {}),
    });
  });
  afterEach(async () => {
    // Back to sample data, so no change is still waiting to be sent.
    await act(async () => {
      setBackendConfigForTests({ url: '', token: '' });
      resetBackendForTests();
    });
    live.restore();
  });

  it('is off at first, and adds a part to what you own once it is on', async () => {
    const list = await renderScreen(<PassesScreen now={new Date(`${TODAY}T12:00:00Z`)} />);
    await waitFor(() => expect(screen.getByTestId('passes-in-net-worth')).toBeTruthy());
    expect(getSettings().giftCardsInNetWorth ?? false).toBe(false);
    await list.unmount();

    const off = await renderScreen(<NetWorthScreen />);
    expect(screen.queryByText('Gift cards')).toBeNull();
    const total = screen.getByTestId('networth-total').props.children as string;
    await off.unmount();

    await renderScreen(<PassesScreen now={new Date(`${TODAY}T12:00:00Z`)} />);
    await fireEvent(screen.getByTestId('passes-in-net-worth'), 'valueChange', true);
    await act(() => settle());
    expect(getSettings().giftCardsInNetWorth).toBe(true);
    await renderScreen(<NetWorthScreen />);
    expect(screen.getByText('Gift cards')).toBeTruthy();
    expect(screen.getByTestId('networth-total').props.children).not.toBe(total);
  });
});
