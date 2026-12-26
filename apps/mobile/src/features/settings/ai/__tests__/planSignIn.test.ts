import { requireOptionalNativeModule } from 'expo';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { redirectSystemPath } from '../../../../app/+native-intent';
import { linkPlan, startPlan } from '../aiApi';
import { signInToPlan } from '../planSignIn';
import { LAST_PAGE, SIGNED_IN } from '../signedIn';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('../aiApi', () => ({ startPlan: jest.fn(), linkPlan: jest.fn() }));

const PAGE = 'https://auth.openai.com/api/accounts/authorize?state=made-up';
const LAST = 'http://127.0.0.1:1455/auth/callback?code=made-up&state=made-up';

/** The Android app's listener, and a browser that is closed when the test says so. */
function phone() {
  const events: string[] = [];
  let hear: ((e: { address: string }) => void) | null = null;
  let closeBrowser!: () => void;
  const closed = new Promise<void>((resolve) => (closeBrowser = resolve));
  const module = {
    start: jest.fn(async () => 1455),
    stop: jest.fn(async () => void events.push('stopped')),
    addListener: jest.fn((_: string, listener: typeof hear) => {
      hear = listener;
      return { remove: () => (hear = null) };
    }),
  };
  jest.mocked(requireOptionalNativeModule).mockReturnValue(module);
  jest.mocked(startPlan).mockResolvedValue({ url: PAGE, returnsTo: LAST.split('?')[0]! });
  jest
    .mocked(linkPlan)
    .mockImplementation(async (address) => void events.push(`linked ${address}`));
  jest
    .mocked(WebBrowser.openAuthSessionAsync)
    .mockImplementation(() => closed.then(() => ({ type: 'dismiss' }) as never));
  return { module, events, closeBrowser, comeBack: () => hear?.({ address: LAST }) };
}

const opened = async () => {
  while (!jest.mocked(WebBrowser.openAuthSessionAsync).mock.calls.length)
    await new Promise((r) => setTimeout(r, 1));
};

beforeEach(() => jest.clearAllMocks());

describe('signing in to a plan in the Android app', () => {
  it('links it while the browser is still in front, and stops waiting only then', async () => {
    const { module, events, comeBack } = phone();
    const result = signInToPlan();
    await opened();
    expect(module.start).toHaveBeenCalledWith(1455, '/auth/callback', LAST_PAGE);
    expect(startPlan).toHaveBeenCalledWith(1455);
    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(PAGE, SIGNED_IN);
    comeBack();
    expect(await result).toBe('linked');
    expect(events).toEqual([`linked ${LAST}`, 'stopped']);
  });

  it('gives a sleeping app a moment to hear of it after you are back', async () => {
    const { closeBrowser, comeBack } = phone();
    const result = signInToPlan();
    await opened();
    closeBrowser();
    setTimeout(comeBack, 50);
    expect(await result).toBe('linked');
  });

  it('asks for the address when the browser was closed before that', async () => {
    const { module, closeBrowser } = phone();
    const result = signInToPlan();
    await opened();
    closeBrowser();
    expect(await result).toBe('paste');
    expect(linkPlan).not.toHaveBeenCalled();
    expect(module.stop).toHaveBeenCalled();
  });

  it('goes on without the listener when it cannot start, and says why linking failed', async () => {
    const { module, comeBack } = phone();
    module.start.mockRejectedValue(new Error('no port'));
    jest.mocked(linkPlan).mockRejectedValue(new Error("You didn't allow it."));
    const result = signInToPlan();
    await opened();
    expect(startPlan).toHaveBeenCalledWith(undefined);
    comeBack();
    await expect(result).rejects.toThrow("You didn't allow it.");
    expect(module.stop).toHaveBeenCalled();
  });
});

it('opens the page and asks for its last address where nothing can wait for it', async () => {
  phone();
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  expect(await signInToPlan()).toBe('paste');
  expect(Linking.openURL).toHaveBeenCalledWith(PAGE);
});

describe('coming back from a browser', () => {
  const to = (path: string, initial = false) => redirectSystemPath({ path, initial });

  it('leaves the page that opened it on screen', () => {
    expect(to(SIGNED_IN)).toBeNull();
    expect(to('billionaire://link?status=ok')).toBeNull();
  });

  it('opens that page when the phone closed the app meanwhile', () => {
    expect(to(SIGNED_IN, true)).toBe('/settings/ai');
    expect(to('billionaire://link?status=ok', true)).toBe('billionaire://link?status=ok');
  });

  it('lets every other address through', () => {
    expect(to('passbook://transactions')).toBe('passbook://transactions');
  });
});
