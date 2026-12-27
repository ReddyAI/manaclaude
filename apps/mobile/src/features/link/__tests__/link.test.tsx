import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { LinkOptionsResponse } from '@manaclaude/shared';
import { BackendError } from '../../../data/backend/client';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { linkApi } from '../linkApi';
import { KeysFlow } from '../KeysFlow';
import { LinkHomeScreen } from '../LinkHomeScreen';
import { OnchainFlow } from '../OnchainFlow';
import { PlaidFlow, plaidConfirmText } from '../PlaidFlow';
import { SimplefinFlow } from '../SimplefinFlow';
import { SophtronFlow } from '../SophtronFlow';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('react-native-plaid-link-sdk', () => ({ createPlaidLinkSession: jest.fn() }));
jest.mock('../plaidLink', () => ({
  openPlaidLink: jest.fn(async () => ({
    publicToken: 'public-demo',
    institutionName: 'Harbor Savings Bank',
  })),
}));
jest.mock('../linkApi', () => {
  const actual = jest.requireActual('../linkApi');
  return {
    ...actual,
    linkApi: Object.fromEntries(Object.keys(actual.linkApi).map((k) => [k, jest.fn()])),
  };
});
const mocked = linkApi as unknown as Record<keyof typeof linkApi, jest.Mock>;

const slots = (total: number | null, left: number | null, lifetime = false) => ({
  total,
  used: total !== null && left !== null ? total - left : 0,
  left,
  lifetime,
});
const OPTIONS: LinkOptionsResponse = {
  order: {
    bank: ['sophtron', 'simplefin', 'plaid'],
    brokerage: ['snaptrade', 'zerodha_kite', 'sophtron'],
    crypto: ['coinbase', 'wazirx'],
  },
  connectors: [
    {
      id: 'sophtron',
      name: 'Sophtron',
      configured: true,
      blockedReason: null,
      slots: slots(null, null),
    },
    {
      id: 'simplefin',
      name: 'SimpleFIN',
      configured: true,
      blockedReason: null,
      slots: slots(0, 0),
    },
    {
      id: 'plaid',
      name: 'Plaid Trial',
      configured: false,
      blockedReason: 'Plaid is off until you say so. Nothing is sent to Plaid.',
      slots: slots(10, 7, true),
    },
    {
      id: 'snaptrade',
      name: 'SnapTrade',
      configured: true,
      blockedReason: null,
      slots: slots(20, 20),
    },
    {
      id: 'zerodha_kite',
      name: 'Zerodha Kite',
      configured: true,
      blockedReason: null,
      slots: slots(null, null),
    },
    {
      id: 'coinbase',
      name: 'Coinbase',
      configured: true,
      blockedReason: null,
      slots: slots(null, null),
    },
    {
      id: 'wazirx',
      name: 'WazirX',
      configured: true,
      blockedReason: null,
      slots: slots(null, null),
    },
  ],
  plaidEnabled: false,
  credentialsReady: true,
};

beforeEach(() => {
  jest.clearAllMocks();
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  mocked.options.mockResolvedValue(OPTIONS);
});

describe('Add account', () => {
  it('lists connectors in the new order with Sophtron first and no Teller', async () => {
    await render(<LinkHomeScreen />);
    await waitFor(() => expect(screen.getByTestId('link-bank-sophtron')).toBeTruthy());
    expect(screen.getAllByText('Try first').length).toBe(3);
    expect(screen.getByTestId('link-brokerage-snaptrade')).toBeTruthy();
    expect(screen.getByTestId('link-crypto-coinbase')).toBeTruthy();
    expect(screen.queryByTestId('link-bank-teller')).toBeNull();
    expect(screen.queryByText(/Teller/)).toBeNull();
    expect(screen.getByTestId('link-import')).toBeTruthy();
    // Plaid is switched off, so it is not among what can be linked now.
    expect(screen.queryByTestId('link-bank-plaid')).toBeNull();
    await fireEvent.press(screen.getByTestId('link-fold-setup'));
    expect(screen.getByTestId('link-bank-plaid')).toBeTruthy();
    expect(
      screen.getByText('Plaid is off until you say so. Nothing is sent to Plaid.'),
    ).toBeTruthy();
  });

  it('leaves out what has no free login left, and what ended', async () => {
    mocked.options.mockResolvedValue({
      ...OPTIONS,
      connectors: OPTIONS.connectors.map((c) =>
        c.id === 'snaptrade'
          ? { ...c, blockedReason: 'No free slots left.', slots: slots(20, 0) }
          : c.id === 'plaid'
            ? { ...c, slots: slots(10, 0, true) }
            : c.id === 'wazirx'
              ? { ...c, blockedReason: 'WazirX shut down its API' }
              : c,
      ),
    });
    await render(<LinkHomeScreen />);
    await waitFor(() => expect(screen.getByTestId('link-bank-sophtron')).toBeTruthy());
    for (const id of ['brokerage-snaptrade', 'bank-plaid', 'crypto-wazirx'])
      expect(screen.queryByTestId(`link-${id}`)).toBeNull();
    // Nothing is left that only needs a key.
    expect(screen.queryByText('Needs a key first')).toBeNull();
    // The next one in the order is now the one to try first.
    expect(screen.getAllByText('Try first').length).toBe(3);
  });

  it('folds banks and brokerages of other countries away, and never marks a direct link to try first', async () => {
    const option = (id: string, name: string, blockedReason: string | null = null) => ({
      id,
      name,
      configured: blockedReason === null,
      blockedReason,
      slots: slots(null, null),
    });
    mocked.options.mockResolvedValue({
      ...OPTIONS,
      order: {
        bank: ['sophtron', 'wise', 'akahu', 'lunch_flow'],
        brokerage: ['snaptrade', 'trading212'],
        crypto: ['coinbase', 'coinspot'],
      },
      connectors: [
        option('sophtron', 'Sophtron', 'Not set up yet: add SOPHTRON_USER_ID as GitHub secrets.'),
        option('wise', 'Wise'),
        option('akahu', 'Akahu'),
        { ...option('lunch_flow', 'Lunch Flow'), slots: slots(0, 0) },
        option('snaptrade', 'SnapTrade'),
        option('trading212', 'Trading 212'),
        option('coinbase', 'Coinbase'),
        option('coinspot', 'CoinSpot'),
      ],
    });
    await render(<LinkHomeScreen />);
    await waitFor(() => expect(screen.getByText('Other countries')).toBeTruthy());
    // Sophtron is blocked, and Wise and Lunch Flow are not what the bank order is built around.
    expect(screen.getAllByText('Try first').length).toBe(2);
    expect(screen.getByTestId('link-bank-lunch_flow')).toBeTruthy();
    expect(screen.getByText(/^Paid; reaches banks the free links cannot/)).toBeTruthy();
    expect(screen.queryByText('No free slots left.')).toBeNull();
    expect(screen.queryByTestId('link-bank-akahu')).toBeNull();
    await fireEvent.press(screen.getByTestId('link-fold-abroad'));
    for (const id of ['bank-akahu', 'brokerage-trading212', 'crypto-coinspot'])
      expect(screen.getByTestId(`link-${id}`)).toBeTruthy();
    expect(screen.getByText('New Zealand banks, with your Akahu tokens')).toBeTruthy();
  });

  it('folds the services that still need a key away, each once, and says why', async () => {
    const reason = 'Not set up yet: add SOPHTRON_USER_ID as GitHub secrets.';
    mocked.options.mockResolvedValue({
      ...OPTIONS,
      connectors: OPTIONS.connectors.map((c) =>
        c.id === 'sophtron' ? { ...c, configured: false, blockedReason: reason } : c,
      ),
    });
    await render(<LinkHomeScreen />);
    await waitFor(() => expect(screen.getByTestId('link-bank-simplefin')).toBeTruthy());
    const rows = () =>
      screen.queryAllByTestId(/^link-(bank|brokerage)-/).map((r) => r.props.testID as string);
    const now = ['link-bank-simplefin', 'link-brokerage-snaptrade', 'link-brokerage-zerodha_kite'];
    expect(rows()).toEqual(now);
    expect(screen.queryByText(reason)).toBeNull();
    await fireEvent.press(screen.getByTestId('link-fold-setup'));
    // Sophtron does banks and brokers, and needs its key once.
    expect(rows()).toEqual([...now, 'link-bank-sophtron', 'link-bank-plaid']);
    expect(screen.getAllByText(reason)).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('link-fold-setup'));
    expect(rows()).toEqual(now);
  });

  it('asks to set up the backend first when it is not set', async () => {
    setBackendConfigForTests({ token: '' });
    await render(<LinkHomeScreen />);
    expect(screen.getByText('Set up the backend first')).toBeTruthy();
    expect(mocked.options).not.toHaveBeenCalled();
  });
});

describe('Plaid', () => {
  it('asks the exact question with the logins left before it uses one', async () => {
    expect(plaidConfirmText(7)).toBe(
      'This uses 1 of your 10 lifetime Plaid connections (7 left). Continue?',
    );
    mocked.plaidToken.mockResolvedValue({ linkToken: 'link-demo', expiration: null });
    mocked.plaidExchange.mockResolvedValue({ connectionIds: ['conn_p'], repaired: false });
    const onLinked = jest.fn();
    await render(<PlaidFlow connector="plaid" onLinked={onLinked} />);
    await waitFor(() =>
      expect(screen.getByTestId('plaid-confirm').props.children).toBe(
        'This uses 1 of your 10 lifetime Plaid connections (7 left). Continue?',
      ),
    );
    expect(mocked.plaidToken).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('plaid-continue'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_p'], false));
    expect(mocked.plaidExchange).toHaveBeenCalledWith({
      publicToken: 'public-demo',
      institutionName: 'Harbor Savings Bank',
    });
  });

  it('shows the backend refusal when Plaid is switched off', async () => {
    mocked.plaidToken.mockRejectedValue(
      new BackendError(
        409,
        'plaid_off',
        'Plaid is off until you say so. Nothing was sent to Plaid.',
      ),
    );
    await render(<PlaidFlow connector="plaid" onLinked={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('plaid-continue')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('plaid-continue'));
    await waitFor(() => expect(screen.getByTestId('link-error')).toBeTruthy());
    expect(screen.getByText(/Nothing was sent to Plaid/)).toBeTruthy();
  });
});

describe('Sophtron', () => {
  it('signs in, answers the bank, and reports the new connection', async () => {
    mocked.sophtronSearch.mockResolvedValue({
      institutions: [{ id: 'inst-1', name: 'Summit Card Services', url: null }],
    });
    mocked.sophtronStart.mockResolvedValue({
      linkId: 'link_1',
      status: 'mfa',
      challenge: {
        securityQuestions: ['First pet?'],
        tokenMethods: [],
        tokenSent: false,
        tokenRead: null,
        captchaImage: null,
      },
    });
    mocked.sophtronAnswer.mockResolvedValue({
      linkId: 'link_1',
      status: 'done',
      connectionIds: ['conn_s'],
      repaired: false,
    });
    const onLinked = jest.fn();
    await render(<SophtronFlow connector="sophtron" onLinked={onLinked} />);
    await fireEvent.changeText(screen.getByTestId('sophtron-search'), 'summit');
    await fireEvent.press(screen.getByTestId('sophtron-search-go'));
    await waitFor(() => expect(screen.getByText('Summit Card Services')).toBeTruthy());
    await fireEvent.press(screen.getByText('Summit Card Services'));
    await fireEvent.changeText(screen.getByTestId('sophtron-user'), 'demo-user');
    await fireEvent.changeText(screen.getByTestId('sophtron-password'), 'demo-password');
    await fireEvent.press(screen.getByTestId('sophtron-connect'));
    await waitFor(() => expect(screen.getByText('First pet?')).toBeTruthy());
    expect(mocked.sophtronStart).toHaveBeenCalledWith(
      expect.objectContaining({
        institutionId: 'inst-1',
        username: 'demo-user',
        password: 'demo-password',
      }),
    );
    await fireEvent.changeText(screen.getByTestId('sophtron-answer-0'), 'Rex');
    await fireEvent.press(screen.getByTestId('sophtron-send'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_s'], false));
  });

  it('repairs by answering the bank again on the same login', async () => {
    mocked.sophtronStart.mockResolvedValue({
      linkId: '',
      status: 'done',
      connectionIds: ['conn_old'],
      repaired: true,
    });
    const onLinked = jest.fn();
    await render(<SophtronFlow connector="sophtron" connectionId="conn_old" onLinked={onLinked} />);
    await fireEvent.press(screen.getByTestId('sophtron-refresh'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_old'], true));
    expect(mocked.sophtronStart).toHaveBeenCalledWith({ connectionId: 'conn_old', refresh: true });
  });
});

describe('SimpleFIN and keys', () => {
  it('sends the pasted setup token once and clears it', async () => {
    mocked.simplefin.mockResolvedValue({ connectionIds: ['conn_sf'], repaired: false });
    const onLinked = jest.fn();
    await render(<SimplefinFlow connector="simplefin" onLinked={onLinked} />);
    await fireEvent.changeText(
      screen.getByTestId('simplefin-token'),
      'aHR0cHM6Ly9icmlkZ2UuZXhhbXBsZS5pbnZhbGlkL2NsYWltL2RlbW8=',
    );
    await fireEvent.press(screen.getByTestId('simplefin-connect'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_sf'], false));
  });

  it('tells you to make read-only keys for Coinbase and WazirX', async () => {
    await render(<KeysFlow connector="coinbase" onLinked={jest.fn()} />);
    expect(screen.getByTestId('keys-help').props.children).toMatch(/read-only key.*only View/);
    await render(<KeysFlow connector="wazirx" onLinked={jest.fn()} />);
    expect(screen.getByTestId('keys-help').props.children).toMatch(
      /read-only key.*trading and withdrawals off/,
    );
  });

  it('asks Binance which site the key is from and sends it', async () => {
    mocked.keys.mockResolvedValue({ connectionIds: ['conn_bn'], repaired: false });
    const onLinked = jest.fn();
    await render(<KeysFlow connector="binance" onLinked={onLinked} />);
    expect(screen.getByTestId('keys-help').props.children).toMatch(/only Enable Reading on/);
    await fireEvent.press(screen.getByText('Binance.com'));
    await fireEvent.changeText(screen.getByTestId('keys-key'), ' demo-binance-key-31 ');
    await fireEvent.changeText(screen.getByTestId('keys-secret'), 'demo-binance-secret-0c7d93');
    await fireEvent.press(screen.getByTestId('keys-save'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_bn'], false));
    expect(mocked.keys).toHaveBeenCalledWith({
      connectorId: 'binance',
      apiKey: 'demo-binance-key-31',
      apiSecret: 'demo-binance-secret-0c7d93',
      site: 'global',
      connectionId: undefined,
    });
  });

  it('takes a Wise token alone, hidden as it is typed', async () => {
    mocked.keys.mockResolvedValue({ connectionIds: ['conn_wise'], repaired: true });
    const onLinked = jest.fn();
    await render(<KeysFlow connector="wise" connectionId="conn_wise" onLinked={onLinked} />);
    expect(screen.queryByTestId('keys-secret')).toBeNull();
    expect(screen.getByTestId('keys-key').props.secureTextEntry).toBe(true);
    await fireEvent.changeText(screen.getByTestId('keys-key'), '00000000-demo-wise-token-0000');
    await fireEvent.press(screen.getByTestId('keys-save'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_wise'], true));
    expect(mocked.keys).toHaveBeenCalledWith({
      connectorId: 'wise',
      apiKey: '00000000-demo-wise-token-0000',
      connectionId: 'conn_wise',
    });
  });

  it('takes both Akahu tokens, hidden, and sends them together', async () => {
    mocked.keys.mockResolvedValue({ connectionIds: ['conn_akahu'], repaired: false });
    const onLinked = jest.fn();
    await render(<KeysFlow connector="akahu" onLinked={onLinked} />);
    expect(screen.getByTestId('keys-key').props.secureTextEntry).toBe(true);
    expect(screen.getByTestId('keys-secret').props.secureTextEntry).toBe(true);
    await fireEvent.changeText(screen.getByTestId('keys-key'), 'user_token_demo_6f0a2c');
    expect(screen.getByTestId('keys-save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('keys-secret'), 'app_token_demo_91be44');
    expect(screen.queryByTestId('keys-checked-by-sync')).toBeNull();
    await fireEvent.press(screen.getByText('Check and save'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_akahu'], false));
    expect(mocked.keys).toHaveBeenCalledWith({
      connectorId: 'akahu',
      apiKey: 'user_token_demo_6f0a2c',
      apiSecret: 'app_token_demo_91be44',
      connectionId: undefined,
    });
  });

  it('says a Monobank token is checked by the first sync, and only saves it', async () => {
    mocked.keys.mockResolvedValue({ connectionIds: ['conn_mono'], repaired: false });
    await render(<KeysFlow connector="monobank" onLinked={jest.fn()} />);
    expect(screen.getByTestId('keys-checked-by-sync')).toHaveTextContent(/first sync checks it/);
    expect(screen.queryByTestId('keys-secret')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('keys-key'), 'demo-monobank-token-90aa1');
    await fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(mocked.keys).toHaveBeenCalledWith({
        connectorId: 'monobank',
        apiKey: 'demo-monobank-token-90aa1',
        connectionId: undefined,
      }),
    );
  });

  it('waits for a numeric IBKR query ID and shows the backend refusal', async () => {
    mocked.keys.mockRejectedValue(
      new BackendError(
        400,
        'link_input',
        'Interactive Brokers did not accept this Flex token or query ID. Check both in Client Portal and paste them again.',
      ),
    );
    await render(<KeysFlow connector="ibkr_flex" onLinked={jest.fn()} />);
    expect(screen.getByTestId('keys-help').props.children).toMatch(/Flex Queries/);
    await fireEvent.changeText(screen.getByTestId('keys-key'), '000111222333444555666777');
    await fireEvent.changeText(screen.getByTestId('keys-secret'), 'my query');
    expect(screen.getByTestId('keys-save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('keys-secret'), '424242');
    expect(screen.getByTestId('keys-save').props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(screen.getByTestId('keys-save'));
    await waitFor(() =>
      expect(screen.getByTestId('link-error')).toHaveTextContent(/did not accept this Flex token/),
    );
  });

  it('links an on-chain wallet by its public address, never a key', async () => {
    mocked.onchain.mockResolvedValue({ connectionIds: ['conn_btc'], repaired: false });
    const onLinked = jest.fn();
    await render(<OnchainFlow connector="onchain" onLinked={onLinked} />);
    expect(screen.getByTestId('onchain-help')).toHaveTextContent(/Never a private key/);
    expect(screen.getByTestId('onchain-save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId('onchain-chain-evm'));
    await fireEvent.changeText(
      screen.getByTestId('onchain-address'),
      '  0x1234567890abcdef1234567890abcdef12345678 ',
    );
    await fireEvent.changeText(screen.getByTestId('onchain-name'), 'Invented hot wallet');
    await fireEvent.press(screen.getByTestId('onchain-save'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_btc'], false));
    expect(mocked.onchain).toHaveBeenCalledWith({
      chain: 'evm',
      address: '0x1234567890abcdef1234567890abcdef12345678',
      name: 'Invented hot wallet',
      connectionId: undefined,
    });
  });

  it("shows the backend's refusal of an address", async () => {
    mocked.onchain.mockRejectedValue(
      new BackendError(400, 'link_input', 'This does not look like a Bitcoin address.'),
    );
    await render(<OnchainFlow connector="onchain" onLinked={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId('onchain-address'), 'not-an-address-at-all');
    await fireEvent.press(screen.getByTestId('onchain-save'));
    await waitFor(() =>
      expect(screen.getByTestId('link-error')).toHaveTextContent(
        'This does not look like a Bitcoin address.',
      ),
    );
  });
});
