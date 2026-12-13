import { render, screen } from '@testing-library/react-native';
import { installState, isAppleMobile, type BrowserInfo } from '../../install';
import { InstallSection } from '../InstallSection';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_MODE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

function browser(over: Partial<BrowserInfo>): BrowserInfo {
  return {
    userAgent: IPHONE_SAFARI,
    platform: 'iPhone',
    maxTouchPoints: 5,
    standalone: false,
    displayModeStandalone: false,
    ...over,
  };
}

describe('installState', () => {
  it('is native outside a browser', () => {
    expect(installState(null)).toBe('native');
  });

  it('spots Safari and other browsers on an iPhone', () => {
    expect(installState(browser({}))).toBe('ios-safari');
    expect(installState(browser({ userAgent: IPHONE_CHROME }))).toBe('ios-other');
  });

  it('treats an iPad that reports a Mac with a touch screen as an iPad', () => {
    const ipad = browser({ userAgent: IPAD_DESKTOP_MODE, platform: 'MacIntel', maxTouchPoints: 5 });
    expect(isAppleMobile(ipad)).toBe(true);
    expect(installState(ipad)).toBe('ios-safari');
    const mac = browser({ userAgent: IPAD_DESKTOP_MODE, platform: 'MacIntel', maxTouchPoints: 0 });
    expect(installState(mac)).toBe('other-browser');
  });

  it('knows when it already runs from the home screen', () => {
    expect(installState(browser({ standalone: true }))).toBe('installed');
    expect(
      installState(
        browser({ userAgent: ANDROID_CHROME, platform: 'Linux', displayModeStandalone: true }),
      ),
    ).toBe('installed');
  });

  it('calls a desktop or Android browser another browser', () => {
    expect(installState(browser({ userAgent: ANDROID_CHROME, platform: 'Linux' }))).toBe(
      'other-browser',
    );
  });
});

describe('Settings, iPhone and iPad', () => {
  it('is hidden in the Android app', async () => {
    await render(<InstallSection info={null} />);
    expect(screen.queryByTestId('settings-install')).toBeNull();
  });

  it('shows the home-screen steps in Safari on an iPhone', async () => {
    await render(<InstallSection info={browser({})} />);
    expect(screen.getByTestId('settings-install-steps')).toBeTruthy();
    expect(screen.getByText(/Add to Home Screen, then tap Add/)).toBeTruthy();
    expect(screen.getByText(/backend address and token again/)).toBeTruthy();
  });

  it('says so once it runs from the home screen, without the steps', async () => {
    await render(<InstallSection info={browser({ standalone: true })} />);
    expect(screen.getByText('Running from your home screen')).toBeTruthy();
    expect(screen.queryByTestId('settings-install-steps')).toBeNull();
  });
});
