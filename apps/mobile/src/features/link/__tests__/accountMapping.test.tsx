import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { AccountMappingPreview, AccountMappingProviderAccount } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, json } from '../../../data/backend/__tests__/helpers';
import { setFinance } from '../../../data/store';
import { carryPicks, mappingProblems, mappingsOf } from '../accountMapping';
import { ConnectionsCard } from '../ConnectionsCard';
import { ConnectorLinkScreen } from '../ConnectorLinkScreen';
import { pickDate } from '../../../design/components/__tests__/pickDate';

/**
 * Attaching a SimpleFIN login to accounts you already have (Codex's #56).
 * The Worker is a stand-in; every name, id and date is invented.
 */

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('react-native-plaid-link-sdk', () => ({ createPlaidLinkSession: jest.fn() }));
jest.mock('../../../data/backend/sync', () => ({
  ...jest.requireActual('../../../data/backend/sync'),
  refreshDataset: jest.fn(async () => true),
}));

const CONN = 'conn_sf_new';
const provider = (
  id: string,
  patch: Partial<AccountMappingProviderAccount> = {},
): AccountMappingProviderAccount => ({
  providerAccountId: id,
  name: `Bank ${id}`,
  institutionName: 'Harbor Credit Union',
  mask: '4821',
  type: 'checking',
  currency: 'USD',
  linkedAccountId: null,
  retired: false,
  candidates: [
    {
      accountId: 'acc_hand',
      name: 'Checking by hand',
      institutionName: null,
      mask: null,
      connectionId: null,
      connectorId: null,
      earliestSyncFrom: '2026-10-16',
    },
    {
      accountId: 'acc_other',
      name: 'Old login checking',
      institutionName: 'Harbor Credit Union',
      mask: '4821',
      connectionId: 'conn_old',
      connectorId: 'sophtron',
      earliestSyncFrom: null,
    },
  ],
  ...patch,
});
const TOKEN = 'a'.repeat(64);
const previewOf = (accounts: AccountMappingProviderAccount[]): AccountMappingPreview => ({
  connectionId: CONN,
  providerAccounts: accounts,
  previewToken: TOKEN,
});

describe('account mapping rules', () => {
  const p = previewOf([provider('p1'), provider('p2'), provider('p3', { candidates: [] })]);

  it('keeps new accounts out of the commit and checks the start date against the newest entry', () => {
    expect(mappingsOf(p, {})).toEqual([]);
    const early = { p1: { accountId: 'acc_hand', syncFrom: '2026-10-15' } };
    expect(mappingProblems(p, early)).toEqual([
      '"Checking by hand" already has entries up to the day before 2026-10-16, so "Bank p1" can start on 2026-10-16 at the earliest.',
    ]);
    expect(mappingProblems(p, { p1: { accountId: 'acc_hand', syncFrom: '16/10/2026' } })).toEqual([
      'Pick the day "Bank p1" starts on.',
    ]);
    const ok = { p1: { accountId: 'acc_hand', syncFrom: '2026-10-16' } };
    expect(mappingProblems(p, ok)).toEqual([]);
    expect(mappingsOf(p, ok)).toEqual([
      { providerAccountId: 'p1', accountId: 'acc_hand', syncFrom: '2026-10-16' },
    ]);
  });

  it('allows each of your accounts once', () => {
    const twice = {
      p1: { accountId: 'acc_other', syncFrom: '2026-11-01' },
      p2: { accountId: 'acc_other', syncFrom: '2026-11-01' },
    };
    expect(mappingProblems(p, twice)).toEqual([
      'Each of your accounts can take over one bank account only.',
    ]);
  });

  it('drops picks that a new list no longer offers', () => {
    const picks = {
      p1: { accountId: 'acc_hand', syncFrom: '2026-10-16' },
      p2: { accountId: 'acc_other', syncFrom: '2026-11-01' },
    };
    const next = previewOf([
      provider('p1'),
      provider('p2', { candidates: provider('p2').candidates.slice(0, 1) }),
    ]);
    expect(carryPicks(picks, next)).toEqual({ p1: picks.p1 });
  });
});

describe('the review step', () => {
  let backend: ReturnType<typeof fakeBackend>;
  beforeEach(() => {
    jest.clearAllMocks();
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
    setFinance(createSampleData());
  });
  afterEach(() => backend?.restore());

  const sync = () =>
    json(200, {
      connectionId: CONN,
      connectorId: 'simplefin',
      outcome: 'ok',
      more: false,
      status: 'healthy',
      error: null,
      summary: null,
    });

  it('SimpleFIN with attach on: holds the sync, sends the choice, then syncs', async () => {
    backend = fakeBackend({
      'POST /v1/link/simplefin': () => json(201, { connectionIds: [CONN], repaired: false }),
      'POST /v1/connections/conn_sf_new/account-mapping/preview': () =>
        json(
          200,
          previewOf([
            provider('p1'),
            provider('p2', { linkedAccountId: null, retired: true, candidates: [] }),
          ]),
        ),
      'POST /v1/connections/conn_sf_new/account-mapping/commit': (c) =>
        json(200, {
          connectionId: CONN,
          mappings: (c.body as { mappings: unknown[] }).mappings,
          replayed: false,
        }),
      'POST /v1/connections/conn_sf_new/sync': sync,
    });
    await render(<ConnectorLinkScreen connector="simplefin" />);
    const toggle = screen.getByTestId('link-attach');
    if (!toggle.props.accessibilityState?.checked) await fireEvent(toggle, 'valueChange', true);
    await fireEvent.changeText(screen.getByTestId('simplefin-token'), 'x'.repeat(40));
    await fireEvent.press(screen.getByTestId('simplefin-connect'));
    await waitFor(() => expect(screen.getByTestId('mapping-step')).toBeTruthy());
    expect(backend.sent('POST /v1/link/simplefin')[0]!.body).toMatchObject({
      reviewAccounts: true,
    });
    expect(backend.sent('POST /v1/connections/conn_sf_new/sync')).toHaveLength(0);
    expect(screen.getByText(/replaced at the bank/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('mapping-p1-acc_hand'));
    expect(screen.getByTestId('mapping-p1-from')).toHaveTextContent(/Fri, Oct 16, 2026/);
    await pickDate('mapping-p1-from', '2026-10-20');
    await fireEvent.press(screen.getByTestId('mapping-confirm'));
    await waitFor(() =>
      expect(backend.sent('POST /v1/connections/conn_sf_new/sync')).toHaveLength(1),
    );
    expect(
      backend.sent('POST /v1/connections/conn_sf_new/account-mapping/commit')[0]!.body,
    ).toEqual({
      previewToken: TOKEN,
      mappings: [{ providerAccountId: 'p1', accountId: 'acc_hand', syncFrom: '2026-10-20' }],
    });
  });

  it('attach off: the link is sent as before and goes straight to the sync', async () => {
    backend = fakeBackend({
      'POST /v1/link/simplefin': () => json(201, { connectionIds: [CONN], repaired: false }),
      'POST /v1/connections/conn_sf_new/sync': sync,
    });
    await render(<ConnectorLinkScreen connector="simplefin" />);
    const toggle = screen.getByTestId('link-attach');
    if (toggle.props.accessibilityState?.checked) await fireEvent(toggle, 'valueChange', false);
    await fireEvent.changeText(screen.getByTestId('simplefin-token'), 'x'.repeat(40));
    await fireEvent.press(screen.getByTestId('simplefin-connect'));
    await waitFor(() =>
      expect(backend.sent('POST /v1/connections/conn_sf_new/sync')).toHaveLength(1),
    );
    expect(backend.sent('POST /v1/link/simplefin')[0]!.body).not.toHaveProperty('reviewAccounts');
    expect(screen.queryByTestId('mapping-step')).toBeNull();
  });

  it('a lost answer is sent again unchanged; a changed list is read again', async () => {
    let commits = 0;
    let previews = 0;
    backend = fakeBackend({
      'POST /v1/connections/conn_sf_new/account-mapping/preview': () => {
        previews += 1;
        return json(200, previewOf([provider('p1')]));
      },
      'POST /v1/connections/conn_sf_new/account-mapping/commit': (c) => {
        commits += 1;
        if (commits === 1)
          return json(409, {
            error: 'account_mapping_changed',
            message: 'The account review changed.',
          });
        if (commits === 2) return json(500, { error: 'internal', message: '' });
        return json(200, {
          connectionId: CONN,
          mappings: (c.body as { mappings: unknown[] }).mappings,
          replayed: true,
        });
      },
      'POST /v1/connections/conn_sf_new/sync': sync,
    });
    await render(<ConnectorLinkScreen connector="simplefin" connectionId={CONN} review />);
    await waitFor(() => expect(screen.getByTestId('mapping-step')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('mapping-p1-acc_other'));
    await fireEvent.press(screen.getByTestId('mapping-confirm'));
    await waitFor(() => expect(screen.getByTestId('mapping-notice')).toBeTruthy());
    expect(previews).toBe(2);
    // The pick survived the new list.
    expect(screen.getByTestId('mapping-p1-from')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('mapping-confirm'));
    await waitFor(() => expect(screen.getByTestId('mapping-retry')).toBeTruthy());
    expect(backend.sent('POST /v1/connections/conn_sf_new/sync')).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('mapping-retry'));
    await waitFor(() =>
      expect(backend.sent('POST /v1/connections/conn_sf_new/sync')).toHaveLength(1),
    );
    const sent = backend.sent('POST /v1/connections/conn_sf_new/account-mapping/commit');
    expect(sent[2]!.body).toEqual(sent[1]!.body);
  });

  it('a history conflict is shown and nothing syncs', async () => {
    backend = fakeBackend({
      'POST /v1/connections/conn_sf_new/account-mapping/preview': () =>
        json(200, previewOf([provider('p1')])),
      'POST /v1/connections/conn_sf_new/account-mapping/commit': () =>
        json(409, {
          error: 'account_mapping_history_conflict',
          message: 'Saved imports would fall on the wrong side of the History sources cutoff.',
        }),
    });
    await render(<ConnectorLinkScreen connector="simplefin" connectionId={CONN} review />);
    await waitFor(() => expect(screen.getByTestId('mapping-step')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('mapping-p1-acc_hand'));
    await fireEvent.press(screen.getByTestId('mapping-confirm'));
    await waitFor(() =>
      expect(screen.getByTestId('mapping-error')).toHaveTextContent(/History sources cutoff/),
    );
    expect(screen.queryByTestId('mapping-retry')).toBeNull();
    expect(backend.sent('POST /v1/connections/conn_sf_new/sync')).toHaveLength(0);
  });

  it('keeping everything new sends an empty list', async () => {
    backend = fakeBackend({
      'POST /v1/connections/conn_sf_new/account-mapping/preview': () =>
        json(200, previewOf([provider('p1')])),
      'POST /v1/connections/conn_sf_new/account-mapping/commit': () =>
        json(200, { connectionId: CONN, mappings: [], replayed: false }),
      'POST /v1/connections/conn_sf_new/sync': sync,
    });
    await render(<ConnectorLinkScreen connector="simplefin" connectionId={CONN} review />);
    await waitFor(() => expect(screen.getByTestId('mapping-confirm')).toBeTruthy());
    expect(screen.getByText('Keep them all new and sync')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('mapping-confirm'));
    await waitFor(() =>
      expect(backend.sent('POST /v1/connections/conn_sf_new/sync')).toHaveLength(1),
    );
    expect(
      backend.sent('POST /v1/connections/conn_sf_new/account-mapping/commit')[0]!.body,
    ).toEqual({
      previewToken: TOKEN,
      mappings: [],
    });
  });
});

describe('a review left waiting', () => {
  let backend: ReturnType<typeof fakeBackend>;
  afterEach(() => backend?.restore());

  it('Accounts offers Choose accounts for it, which opens the review', async () => {
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
    const data = createSampleData();
    setFinance(data);
    const waiting = data.connections[0]!;
    backend = fakeBackend({
      'GET /v1/connections': () =>
        json(200, {
          connections: data.connections.map((c) => ({
            ...c,
            accountMappingPending: c.id === waiting.id,
          })),
        }),
    });
    await render(<ConnectionsCard />);
    await waitFor(() => expect(screen.getByTestId(`review-${waiting.id}`)).toBeTruthy());
    await fireEvent.press(screen.getByTestId(`review-${waiting.id}`));
    expect(mockRouter.push).toHaveBeenCalledWith(
      `/link/${waiting.connectorId}?connectionId=${waiting.id}&review=1`,
    );
    expect(screen.queryByTestId(`review-${data.connections[1]!.id}`)).toBeNull();
  });
});
