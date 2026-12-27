import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Account, LinkOptionsResponse } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import * as WebBrowser from 'expo-web-browser';
import { BackendError } from '../../../data/backend/client';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { setFinance } from '../../../data/store';
import { EnableBankingFlow } from '../EnableBankingFlow';
import { LinkHomeScreen } from '../LinkHomeScreen';
import { linkApi } from '../linkApi';
import { PropertyFlow } from '../PropertyFlow';
import { TradeRepublicFlow } from '../TradeRepublicFlow';

/** The new link screens. The Worker is mocked; every name, number and code is invented. */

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
jest.mock('expo-linking', () => ({
  createURL: (path: string, { scheme }: { scheme: string }) => `${scheme}://${path}`,
}));
jest.mock('../linkApi', () => {
  const actual = jest.requireActual('../linkApi');
  return {
    ...actual,
    linkApi: Object.fromEntries(Object.keys(actual.linkApi).map((k) => [k, jest.fn()])),
  };
});
const mocked = linkApi as unknown as Record<keyof typeof linkApi, jest.Mock>;
const openAuth = WebBrowser.openAuthSessionAsync as jest.Mock;

const none = { total: null, used: 0, left: null, lifetime: false };
const option = (id: string, name: string, blockedReason: string | null = null) => ({
  id,
  name,
  configured: blockedReason === null,
  blockedReason,
  slots: none,
});

const HOME = 'acc_demo_home';
function withManualHome() {
  const data = createSampleData();
  const home: Account = {
    ...data.accounts[0]!,
    id: HOME,
    name: 'Lake House',
    type: 'property',
    subtype: null,
    currency: 'USD',
    connectionId: null,
    externalId: null,
    hidden: false,
  };
  setFinance({ ...data, accounts: [...data.accounts, home] });
}

beforeEach(() => {
  jest.clearAllMocks();
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  setFinance(createSampleData());
});

describe('Add account', () => {
  it('lists property values, with a plain line when a key is not set', async () => {
    mocked.options.mockResolvedValue({
      order: {
        bank: ['sophtron', 'enable_banking'],
        brokerage: ['snaptrade', 'trade_republic'],
        crypto: [],
        property: ['rentcast', 'realie'],
      },
      connectors: [
        option('sophtron', 'Sophtron'),
        option('enable_banking', 'Enable Banking'),
        option('snaptrade', 'SnapTrade'),
        option('trade_republic', 'Trade Republic'),
        option(
          'rentcast',
          'RentCast',
          'Not set up yet: add RENTCAST_API_KEY as Worker secret (in backend/, run npx wrangler secret put RENTCAST_API_KEY).',
        ),
        option('realie', 'Realie'),
      ],
      plaidEnabled: false,
      credentialsReady: true,
    } satisfies LinkOptionsResponse);
    await render(<LinkHomeScreen />);
    await waitFor(() => expect(screen.getByText('Property values')).toBeTruthy());
    expect(screen.getByTestId('link-property-realie')).toBeTruthy();
    expect(screen.queryByTestId('link-property-rentcast')).toBeNull();
    await fireEvent.press(screen.getByTestId('link-fold-setup'));
    expect(screen.getByText(/Not set up yet: add RENTCAST_API_KEY as Worker secret/)).toBeTruthy();
    // EU and UK links go under Other countries.
    await fireEvent.press(screen.getByTestId('link-fold-abroad'));
    expect(screen.getByTestId('link-bank-enable_banking')).toBeTruthy();
    expect(screen.getByTestId('link-brokerage-trade_republic')).toBeTruthy();
  });

  it('shows no property section for a backend that does not offer it', async () => {
    mocked.options.mockResolvedValue({
      order: { bank: ['sophtron'], brokerage: [], crypto: [] },
      connectors: [option('sophtron', 'Sophtron')],
      plaidEnabled: false,
      credentialsReady: true,
    } satisfies LinkOptionsResponse);
    await render(<LinkHomeScreen />);
    await waitFor(() => expect(screen.getByTestId('link-bank-sophtron')).toBeTruthy());
    expect(screen.queryByText('Property values')).toBeNull();
  });
});

describe('Property value', () => {
  it('sends the address and the hand-kept account that takes the value', async () => {
    withManualHome();
    mocked.property.mockResolvedValue({ connectionIds: ['conn_rc_1'], repaired: false });
    const onLinked = jest.fn();
    await render(<PropertyFlow connector="rentcast" onLinked={onLinked} />);
    const save = screen.getByTestId('property-save');
    await fireEvent.changeText(screen.getByTestId('property-street'), '12 Demo Pine Ln');
    await fireEvent.changeText(screen.getByTestId('property-state'), 'fl');
    // RentCast needs the city.
    expect(save.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId('property-city'), 'Ocala');
    await fireEvent.changeText(screen.getByTestId('property-zip'), '34470');
    await fireEvent.press(screen.getByTestId(`property-account-${HOME}`));
    await fireEvent.press(screen.getByTestId('property-save'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_rc_1'], false));
    expect(mocked.property).toHaveBeenCalledWith({
      provider: 'rentcast',
      street: '12 Demo Pine Ln',
      state: 'FL',
      city: 'Ocala',
      zip: '34470',
      accountId: HOME,
      connectionId: undefined,
    });
  });

  it('says plainly when the provider key is not set', async () => {
    mocked.property.mockRejectedValue(
      new BackendError(
        409,
        'not_configured',
        'Realie is not set up yet: add REALIE_API_KEY as Worker secret.',
      ),
    );
    await render(<PropertyFlow connector="realie" onLinked={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId('property-street'), '12 Demo Pine Ln');
    await fireEvent.changeText(screen.getByTestId('property-state'), 'FL');
    await fireEvent.press(screen.getByTestId('property-save'));
    await waitFor(() =>
      expect(screen.getByTestId('link-error').props.children).toMatch(
        /REALIE_API_KEY as Worker secret\. Until then, keep this property's value by hand/,
      ),
    );
  });
});

describe('Enable Banking', () => {
  it('lists the banks of a country, opens the chosen one, and finishes from the saved status', async () => {
    mocked.enableBankingBanks.mockResolvedValue({
      banks: [
        { name: 'Demo Sparkasse', country: 'DE', maxConsentDays: 90 },
        { name: 'Musterbank', country: 'DE', maxConsentDays: null },
      ],
    });
    mocked.enableBankingStart.mockResolvedValue({
      linkId: 'link_demo',
      url: 'https://bank.example.invalid/consent',
    });
    openAuth.mockResolvedValue({
      type: 'success',
      url: 'billionaire://link?link=enable_banking&status=ok',
    });
    mocked.enableBankingStatus.mockResolvedValue({
      linkId: 'link_demo',
      status: 'done',
      completion: { connectionIds: ['conn_eb_1'], repaired: false },
    });
    const onLinked = jest.fn();
    await render(<EnableBankingFlow connector="enable_banking" onLinked={onLinked} />);
    await fireEvent.press(screen.getByTestId('eb-country-DE'));
    await waitFor(() => expect(screen.getByTestId('eb-bank-Musterbank')).toBeTruthy());
    expect(mocked.enableBankingBanks).toHaveBeenCalledWith('DE');
    await fireEvent.changeText(screen.getByTestId('eb-search'), 'spark');
    expect(screen.queryByTestId('eb-bank-Musterbank')).toBeNull();
    await fireEvent.press(screen.getByTestId('eb-bank-Demo Sparkasse'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_eb_1'], false));
    expect(mocked.enableBankingStart).toHaveBeenCalledWith(
      expect.objectContaining({ country: 'DE', bank: 'Demo Sparkasse' }),
    );
    expect(openAuth).toHaveBeenCalledWith(
      'https://bank.example.invalid/consent',
      'billionaire://link',
    );
  });

  it('saves nothing when the bank page is closed, and lets you check again', async () => {
    mocked.enableBankingBanks.mockResolvedValue({
      banks: [{ name: 'Demo Sparkasse', country: 'GB', maxConsentDays: 90 }],
    });
    mocked.enableBankingStart.mockResolvedValue({ linkId: 'link_demo', url: 'https://b.invalid' });
    openAuth.mockResolvedValue({ type: 'cancel' });
    mocked.enableBankingStatus.mockResolvedValue({
      linkId: 'link_demo',
      status: 'pending',
      completion: null,
    });
    const onLinked = jest.fn();
    await render(<EnableBankingFlow connector="enable_banking" onLinked={onLinked} />);
    await fireEvent.press(screen.getByTestId('eb-country-GB'));
    await waitFor(() => expect(screen.getByTestId('eb-bank-Demo Sparkasse')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('eb-bank-Demo Sparkasse'));
    await waitFor(() =>
      expect(screen.getByTestId('link-error').props.children).toMatch(/nothing was saved yet/),
    );
    mocked.enableBankingStatus.mockResolvedValue({
      linkId: 'link_demo',
      status: 'done',
      completion: { connectionIds: ['conn_eb_2'], repaired: false },
    });
    await fireEvent.press(screen.getByTestId('eb-check'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_eb_2'], false));
  });
});

describe('Trade Republic', () => {
  it('takes the phone and a hidden PIN, then the code, and clears the PIN', async () => {
    mocked.tradeRepublicStart.mockResolvedValue({
      linkId: 'link_tr',
      channel: 'app',
      countdownSeconds: 30,
    });
    mocked.tradeRepublicCode
      .mockRejectedValueOnce(
        new BackendError(400, 'link_input', 'Trade Republic did not accept that code.'),
      )
      .mockResolvedValueOnce({ connectionIds: ['conn_tr_1'], repaired: false });
    const onLinked = jest.fn();
    await render(<TradeRepublicFlow connector="trade_republic" onLinked={onLinked} />);
    expect(screen.getByTestId('tr-pin').props.secureTextEntry).toBe(true);
    await fireEvent.changeText(screen.getByTestId('tr-phone'), '+49 151 0000 0000');
    await fireEvent.changeText(screen.getByTestId('tr-pin'), '48a17');
    await fireEvent.press(screen.getByTestId('tr-start'));
    await waitFor(() => expect(screen.getByTestId('tr-code')).toBeTruthy());
    expect(mocked.tradeRepublicStart).toHaveBeenCalledWith({
      phoneNumber: '+49 151 0000 0000',
      pin: '4817',
      connectionId: undefined,
    });
    expect(screen.getByTestId('tr-code-help').props.children).toMatch(/Trade Republic app/);
    await fireEvent.changeText(screen.getByTestId('tr-code'), '1111');
    await fireEvent.press(screen.getByTestId('tr-send'));
    await waitFor(() =>
      expect(screen.getByTestId('link-error').props.children).toMatch(/did not accept that code/),
    );
    await fireEvent.changeText(screen.getByTestId('tr-code'), '7351');
    await fireEvent.press(screen.getByTestId('tr-send'));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(['conn_tr_1'], false));
    expect(mocked.tradeRepublicCode).toHaveBeenLastCalledWith('link_tr', '7351');
  });

  it('asks for the country code before sending anything', async () => {
    await render(<TradeRepublicFlow connector="trade_republic" onLinked={jest.fn()} />);
    await fireEvent.changeText(screen.getByTestId('tr-phone'), '0151 0000 0000');
    await fireEvent.changeText(screen.getByTestId('tr-pin'), '4817');
    expect(screen.getByText('Start with + and the country code.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('tr-start'));
    expect(mocked.tradeRepublicStart).not.toHaveBeenCalled();
  });
});
