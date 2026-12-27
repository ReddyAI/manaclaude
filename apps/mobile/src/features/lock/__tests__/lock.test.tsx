import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { requireOptionalNativeModule } from 'expo';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useState } from 'react';
import { AppState, BackHandler, TextInput, View } from 'react-native';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { LayerOverlay } from '../../../design/reach';
import { LockSection } from '../../settings/sections/LockSection';
import { getLock, loadLock, resetLockForTests, turnLockOff } from '../lock';
import { LockHost, LockLayer } from '../LockLayer';
import { expectBack, tripOver } from '../trip';

jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: jest.fn(() => null),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(),
  authenticateAsync: jest.fn(),
  cancelAuthenticate: jest.fn(),
}));

const finger = jest.mocked(LocalAuthentication.authenticateAsync);
const enrolled = jest.mocked(LocalAuthentication.getEnrolledLevelAsync);

/** What the phone does: its secure storage, its clock, and how long the app was away. */
let stored: string | null;
let up: number;
let away: number;
const phone = {
  awayFor: () => {
    const last = away;
    away = 0;
    return last;
  },
  upFor: () => up,
  guard: jest.fn(async () => {}),
  uncover: jest.fn(async () => {}),
  newSalt: () => 'salt',
  // As many rounds as asked for, so a test sees when a PIN was kept with fewer.
  scramble: jest.fn(
    async (pin: string, salt: string, rounds: number) =>
      `${salt}:${rounds / 1000}k:${[...pin].reverse().join('')}`,
  ),
  sameFingers: jest.fn(async () => known),
  trustFingers: jest.fn(async () => (known = true)),
};
/** The phone's fingers are the ones Passbook knows. */
let known: boolean;
let toldApp: ((state: string) => void)[];
let back: Parameters<typeof BackHandler.addEventListener>[1][];

/** The app comes to the front again after `ms` out of sight. */
async function comeBack(ms: number) {
  away = ms;
  up += ms;
  await act(async () => toldApp.forEach((tell) => tell('active')));
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
async function type(pin: string) {
  for (const d of pin) await press(`pin-${d}`);
}

const drawOver = (layer: number) => <LockLayer layer={layer} />;
function App({ children }: { children?: React.ReactNode }) {
  return (
    <LayerOverlay value={drawOver}>
      <View>{children}</View>
      <LockHost />
    </LayerOverlay>
  );
}
/** The app as it starts on the phone, with whatever is in its storage. */
async function startApp(children?: React.ReactNode) {
  resetLockForTests();
  await loadLock();
  return render(<App>{children}</App>);
}

/** Turns the lock on through its page. */
async function turnOn(pin: string) {
  await press('switch-lock');
  await type(pin);
  await press('pin-next');
  await type(pin);
  await waitFor(() => expect(getLock().on).toBe(true));
  await waitFor(() => expect(screen.queryByTestId('pin-sheet')).toBeNull());
}

beforeEach(() => {
  jest.clearAllMocks();
  stored = null;
  up = 1_000_000;
  away = 0;
  known = false;
  toldApp = [];
  back = [];
  tripOver();
  jest.mocked(requireOptionalNativeModule).mockReturnValue(phone);
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => stored);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (_, value) => {
    stored = value;
  });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async () => {
    stored = null;
  });
  enrolled.mockResolvedValue(3);
  finger.mockResolvedValue({ success: false, error: 'user_cancel' });
  // React Native's own mock has a function there.
  Object.assign(AppState, { currentState: 'active' });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, tell) => {
    toldApp.push(tell as (state: string) => void);
    return { remove: () => (toldApp = toldApp.filter((t) => t !== tell)) };
  });
  jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, go) => {
    back.push(go);
    return { remove: () => (back = back.filter((b) => b !== go)) };
  });
});
afterEach(() => jest.restoreAllMocks());

describe('turning the lock on', () => {
  it('asks for a PIN twice and keeps it scrambled', async () => {
    await startApp(<LockSection />);
    expect(screen.queryByTestId('lock')).toBeNull();
    await press('switch-lock');
    await type('123');
    expect(screen.getByTestId('pin-next')).toBeDisabled();
    await press('pin-4');
    await press('pin-next');
    expect(screen.getByText('Type it once more')).toBeTruthy();
    await type('1243');
    expect(screen.getByTestId('pin-note')).toHaveTextContent(
      "Those two weren't the same. Choose it once more.",
    );
    expect(stored).toBeNull();
    await type('1234');
    await press('pin-next');
    await type('1234');
    await waitFor(() => expect(getLock().on).toBe(true));
    expect(getLock()).toMatchObject({ digits: 4, finger: true, after: 0, asks: null });
    expect(JSON.parse(stored!)).toMatchObject({
      salt: 'salt',
      scrambled: 'salt:600k:4321',
      rounds: 600_000,
      trusted: true,
    });
    expect(stored).not.toContain('1234');
  });

  it('takes no more than 6 digits, and no finger where none is set up', async () => {
    enrolled.mockResolvedValue(0);
    await startApp(<LockSection />);
    await press('switch-lock');
    await type('1234567');
    await press('pin-next');
    await type('123456');
    await waitFor(() => expect(getLock().on).toBe(true));
    expect(getLock()).toMatchObject({ digits: 6, finger: false });
    expect(screen.getByTestId('switch-finger')).toBeDisabled();
  });

  it('tells the phone when to cover itself, and to stop when it is turned off', async () => {
    await startApp(<LockSection />);
    expect(phone.guard).toHaveBeenLastCalledWith(-1, expect.any(String));
    await turnOn('1234');
    expect(phone.guard).toHaveBeenLastCalledWith(0, expect.any(String));
    await fireEvent.press(screen.getByText('5 minutes'));
    await waitFor(() => expect(phone.guard).toHaveBeenLastCalledWith(300_000, expect.any(String)));
    // Somebody who found the phone open can't turn it off.
    await press('switch-lock');
    expect(screen.getByTestId('lock')).toBeTruthy();
    await press('lock-cancel');
    expect(screen.queryByTestId('lock')).toBeNull();
    expect(getLock().on).toBe(true);
    await press('switch-lock');
    await type('1234');
    await waitFor(() => expect(getLock().on).toBe(false));
    expect(stored).toBeNull();
    expect(phone.guard).toHaveBeenLastCalledWith(-1, expect.any(String));
  });

  it('is only for the app on the phone', async () => {
    jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
    await startApp(<LockSection />);
    expect(screen.getByText(/The lock is in the Android app/)).toBeTruthy();
    expect(screen.queryByTestId('switch-lock')).toBeNull();
  });
});

describe('a locked app', () => {
  beforeEach(async () => {
    const first = await startApp(<LockSection />);
    await turnOn('1234');
    await first.unmount();
  });

  it('starts locked, asks for the finger by itself, and opens with it', async () => {
    let answer!: (a: { success: true }) => void;
    finger.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await startApp();
    expect(screen.getByTestId('lock')).toBeTruthy();
    expect(finger).toHaveBeenCalledTimes(1);
    expect(finger.mock.calls[0]![0]).toMatchObject({
      promptMessage: 'Open Passbook',
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
      biometricsSecurityLevel: 'strong',
    });
    await act(async () => answer({ success: true }));
    expect(screen.queryByTestId('lock')).toBeNull();
  });

  it('opens with the PIN once its last digit is typed', async () => {
    await startApp();
    await type('99');
    await press('pin-back');
    await press('pin-back');
    await type('123');
    expect(screen.getByLabelText('3 of 4 digits typed')).toBeTruthy();
    let done!: (scrambled: string) => void;
    phone.scramble.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)));
    await press('pin-4');
    expect(screen.getByTestId('lock-note')).toHaveTextContent('Checking');
    await act(async () => done('salt:600k:4321'));
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
  });

  it('makes you wait longer after more wrong PINs, also when the app is started again', async () => {
    await startApp();
    for (let i = 0; i < 4; i += 1) await type('0000');
    expect(screen.getByTestId('lock-note')).toHaveTextContent('Wrong PIN');
    await type('0000');
    expect(screen.getByTestId('lock-note')).toHaveTextContent(
      'Too many wrong PINs. Try again in 0:30. Your finger still opens it.',
    );
    expect(screen.getByTestId('pin-1')).toBeDisabled();
    await screen.unmount();
    // Closing the app is no way around it, and neither is turning the phone off and on.
    up += 10_000;
    await startApp();
    expect(screen.getByTestId('lock-note')).toHaveTextContent(/0:20/);
    await screen.unmount();
    up = 5_000;
    await startApp();
    expect(screen.getByTestId('lock-note')).toHaveTextContent(/0:30/);
    await screen.unmount();
    up += 30_000;
    await startApp();
    await type('0000');
    expect(screen.getByTestId('lock-note')).toHaveTextContent(/1:00/);
    await screen.unmount();
    up += 60_000;
    await startApp();
    await type('1234');
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
    expect(getLock().wrong).toBe(0);
  });

  it('wants the PIN once after a finger was added to the phone', async () => {
    finger.mockResolvedValue({ success: true });
    known = false;
    await startApp();
    // Android's window for the finger doesn't even come up.
    expect(finger).not.toHaveBeenCalled();
    expect(screen.getByTestId('lock-note')).toHaveTextContent(
      'A finger was added to this phone. Type your PIN once, then fingers open it again.',
    );
    await press('pin-finger');
    expect(finger).not.toHaveBeenCalled();
    await type('0000');
    expect(phone.trustFingers).toHaveBeenCalledTimes(1);
    await type('1234');
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
    await waitFor(() => expect(known).toBe(true));
    await screen.unmount();
    await startApp();
    await waitFor(() => expect(finger).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('lock')).toBeNull();
  });

  it('keeps a PIN from an older version with more rounds once it is typed right', async () => {
    const { rounds: _r, trusted: _t, ...older } = JSON.parse(stored!) as Record<string, unknown>;
    stored = JSON.stringify({ ...older, scrambled: 'salt:100k:4321' });
    known = false;
    await startApp();
    expect(screen.getByTestId('lock-note')).toHaveTextContent(
      'Type your PIN once. After that your finger opens it again.',
    );
    await type('4321');
    expect(JSON.parse(stored!)).toMatchObject({ scrambled: 'salt:100k:4321', wrong: 1 });
    await type('1234');
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
    await waitFor(() =>
      expect(JSON.parse(stored!)).toMatchObject({
        scrambled: 'salt:600k:4321',
        rounds: 600_000,
        trusted: true,
        wrong: 0,
      }),
    );
    await screen.unmount();
    await startApp();
    await type('1234');
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
  });

  it("doesn't bring back a lock that was turned off while the PIN is kept anew", async () => {
    const { rounds: _r, ...older } = JSON.parse(stored!) as Record<string, unknown>;
    stored = JSON.stringify({ ...older, scrambled: 'salt:100k:4321' });
    await startApp();
    let done!: () => void;
    // The check is quick, the new one takes its time.
    phone.scramble.mockResolvedValueOnce('salt:100k:4321').mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (done = resolve));
      return 'salt:600k:4321';
    });
    await type('1234');
    await waitFor(() => expect(done).toBeDefined());
    await act(async () => turnLockOff());
    await act(async () => done());
    expect(stored).toBeNull();
    expect(getLock().on).toBe(false);
  });

  it('goes on with the PIN where the phone knows no such key', async () => {
    stored = JSON.stringify({ ...JSON.parse(stored!), trusted: false });
    known = false;
    await startApp();
    expect(screen.getByTestId('lock-note')).toHaveTextContent(
      "The phone can't read a finger right now. Use your PIN.",
    );
  });

  it('says so when the phone takes no finger for now', async () => {
    finger.mockResolvedValue({ success: false, error: 'lockout' });
    await startApp();
    expect(await screen.findByText('Too many tries with the finger. Use your PIN.')).toBeTruthy();
  });

  it('leaves the app when you go back, and says what to do about a forgotten PIN', async () => {
    await startApp();
    expect(back.at(-1)!({} as Parameters<(typeof back)[0]>[0])).toBe(true);
    expect(BackHandler.exitApp).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('lock')).toBeTruthy();
    await press('lock-forgot');
    expect(screen.getByTestId('lock-forgot-how')).toHaveTextContent(
      /Open it with your finger, then choose a new PIN/,
    );
  });
});

describe('coming back', () => {
  async function opened(children?: React.ReactNode) {
    const first = await startApp(<LockSection />);
    await turnOn('1234');
    await first.unmount();
    await startApp(children);
    await type('1234');
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
    finger.mockClear();
  }

  it('locks after any absence at first, and not after a question from Android', async () => {
    await opened();
    await comeBack(0);
    expect(screen.queryByTestId('lock')).toBeNull();
    await comeBack(900);
    expect(screen.getByTestId('lock')).toBeTruthy();
    expect(finger).toHaveBeenCalledTimes(1);
    // The finger's window over the app is one of those too: no new one after it was closed.
    await comeBack(0);
    expect(finger).toHaveBeenCalledTimes(1);
    await comeBack(2_000);
    expect(finger).toHaveBeenCalledTimes(2);
  });

  it('waits as long as you chose', async () => {
    await opened(<LockSection />);
    await fireEvent.press(screen.getByText('1 minute'));
    await waitFor(() => expect(getLock().after).toBe(60));
    phone.uncover.mockClear();
    await comeBack(59_000);
    expect(screen.queryByTestId('lock')).toBeNull();
    expect(phone.uncover).toHaveBeenCalled();
    await comeBack(60_000);
    expect(screen.getByTestId('lock')).toBeTruthy();
  });

  it('gives you 5 minutes for a photo, once', async () => {
    await opened();
    await act(async () => expectBack());
    expect(phone.guard).toHaveBeenLastCalledWith(300_000, expect.any(String));
    await comeBack(40_000);
    expect(screen.queryByTestId('lock')).toBeNull();
    expect(phone.guard).toHaveBeenLastCalledWith(0, expect.any(String));
    await comeBack(40_000);
    expect(screen.getByTestId('lock')).toBeTruthy();
  });

  it('covers an open sheet, and keeps what was typed in it', async () => {
    function Form() {
      const [text, setText] = useState('');
      const [open, setOpen] = useState(true);
      return (
        <BottomSheet visible={open} onClose={() => setOpen(false)} title="Form">
          <TextInput value={text} onChangeText={setText} testID="field" />
        </BottomSheet>
      );
    }
    await opened(<Form />);
    await fireEvent.changeText(screen.getByTestId('field'), 'Lunch');
    await comeBack(1_000);
    // One over the pages, one over the sheet. Only the one in front asks.
    expect(screen.getAllByTestId('lock')).toHaveLength(2);
    expect(screen.getAllByTestId('pin-dots')).toHaveLength(1);
    await type('1234');
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
    expect(screen.getByTestId('field').props.value).toBe('Lunch');
  });
});
