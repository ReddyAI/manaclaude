import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { Pass } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { requireOptionalNativeModule } from 'expo';
import * as Clipboard from 'expo-clipboard';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, json, settle } from '../../../data/backend/__tests__/helpers';
import { setFinance } from '../../../data/store';
import { getLock, loadLock, resetLockForTests, setPin, turnLockOff } from '../../lock/lock';
import { LockHost } from '../../lock/LockLayer';
import { renderScreen } from '../../planning/__tests__/helpers';
import { PassDetailScreen } from '../PassDetailScreen';
import { PassesScreen } from '../PassesScreen';
import { resetPassesForTests } from '../passesStore';
import { keyFrom, keyIdOf, openPin, sealPin } from '../pin/cipher';
import { readCode, writeCode } from '../pin/recoveryCode';

let mockFocused = true;
jest.mock('expo-crypto', () => require('../../../../test/cryptoMock').cryptoMock);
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
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => ({ id: 'pass_gc' }),
}));
jest.mock('expo-brightness', () => ({
  getBrightnessAsync: jest.fn(async () => 0.4),
  setBrightnessAsync: jest.fn(async () => {}),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => {}),
  deactivateKeepAwake: jest.fn(async () => {}),
}));
jest.mock('../passEdit', () => ({
  ...jest.requireActual('../passEdit'),
  newId: (prefix: string) => `${prefix}_test_new`,
}));

/** A gift card's PIN, from the form to the page. Every PIN, code and card is invented. */

const NOW = new Date('2026-12-14T12:00:00');
const PIN = '7306';
const LOCK = '1234';
const BITS = Uint8Array.from({ length: 16 }, (_, i) => i * 7 + 3);
const card: Pass = {
  id: 'pass_gc',
  kind: 'gift_card',
  name: 'Invented bookshop card',
  merchant: 'Invented Books',
  currency: 'USD',
  startingBalance: 5_000,
  entries: [],
  code: '6006491234567890',
  codeFormat: 'code128',
  sealedPin: null,
  expiresOn: null,
  notes: null,
  archived: false,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-02T00:00:00.000Z',
};

/** The phone's secure storage, by key. */
let vault: Map<string, string>;
const phone = {
  awayFor: () => 0,
  upFor: () => 1_000_000,
  guard: jest.fn(async () => {}),
  uncover: jest.fn(async () => {}),
  newSalt: () => 'salt',
  scramble: jest.fn(async (pin: string, salt: string) => `${salt}:${[...pin].reverse().join('')}`),
  sameFingers: async () => true,
  trustFingers: async () => true,
  hideFromPictures: jest.fn(async (_on: boolean) => {}),
  clearClipboard: jest.fn(async (_ms: number) => {}),
};
let toldApp: ((state: string) => void)[];
let passes: Pass[];
let keepsPins: boolean | undefined;
let backend: ReturnType<typeof fakeBackend>;

const save = (id: string) => (call: { body?: unknown }) => {
  const saved = { ...card, id, ...(call.body as object) } as Pass;
  passes = [saved, ...passes.filter((p) => p.id !== id)];
  return json(200, { pass: saved, created: false });
};
const sent = (id = 'pass_test_new') => backend.sent(`PUT /v1/passes/${id}`);

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);
async function unlock(pin = LOCK) {
  for (const d of pin) await press(`pin-${d}`);
}
/** The page with the lock over it, as in the app. */
async function open(page: 'list' | 'card') {
  await renderScreen(
    <>
      {page === 'list' ? <PassesScreen now={NOW} /> : <PassDetailScreen now={NOW} />}
      <LockHost />
    </>,
  );
  await act(() => settle());
}
async function fillIn(pin: string) {
  await press('passes-add');
  await type('pass-name', 'Invented cafe card');
  await type('pass-code', '778899');
  await type('pass-pin', pin);
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetPassesForTests();
  resetLockForTests();
  mockFocused = true;
  vault = new Map();
  toldApp = [];
  passes = [card];
  keepsPins = true;
  jest.mocked(requireOptionalNativeModule).mockReturnValue(phone);
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (k) => vault.get(k) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (k, v) => void vault.set(k, v));
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (k) => void vault.delete(k));
  jest.mocked(LocalAuthentication.getEnrolledLevelAsync).mockResolvedValue(0);
  Object.assign(AppState, { currentState: 'active' });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, tell) => {
    toldApp.push(tell as (state: string) => void);
    return { remove: () => (toldApp = toldApp.filter((t) => t !== tell)) };
  });
  setFinance(createSampleData());
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  backend = fakeBackend({
    'GET /v1/passes': () => json(200, { passes, ...(keepsPins && { keepsPins }) }),
    'PUT /v1/passes/pass_gc': save('pass_gc'),
    'PUT /v1/passes/pass_test_new': save('pass_test_new'),
  });
  await loadLock();
  await setPin(LOCK);
});
afterEach(() => {
  backend.restore();
  jest.restoreAllMocks();
});

describe('where a PIN can be kept', () => {
  it('asks for a phone in a browser, and shows none there', async () => {
    jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
    passes = [{ ...card, sealedPin: await sealPin(PIN, card.id, await keyFrom(BITS)) }];
    await open('card');
    expect(screen.getByTestId('pass-pin-text')).toHaveTextContent('••••');
    expect(screen.getByTestId('pass-pin-note')).toHaveTextContent(/^Open this on your phone/);
    expect(screen.queryByTestId('pass-pin-show')).toBeNull();
    await press('pass-edit');
    expect(screen.getByTestId('pass-pin-blocked')).toHaveTextContent(/^Open this on your phone/);
    expect(screen.queryByTestId('pass-pin')).toBeNull();
    // The rest can be changed there, and the PIN stays on the card.
    await type('pass-name', 'Another name');
    await press('pass-save');
    expect(sent('pass_gc')[0]!.body).toMatchObject({ sealedPin: passes[0]!.sealedPin });
  });

  it('says that an older backend needs an update, and never sends the field', async () => {
    keepsPins = undefined;
    const { sealedPin: _none, ...older } = card;
    passes = [older];
    await open('list');
    await press('passes-add');
    expect(screen.getByTestId('pass-pin-blocked')).toHaveTextContent(
      "To keep the card's PIN here, your backend needs an update first.",
    );
    await type('pass-name', 'Invented cafe card');
    await type('pass-code', '778899');
    await press('pass-save');
    expect(sent()[0]!.body).not.toHaveProperty('sealedPin');
  });

  it("doesn't save the card without its PIN when the backend turns out to be older", async () => {
    vault.set('passbook.passPins', JSON.stringify({ use: 'ad4a1d4d', keys: await keys() }));
    backend.restore();
    backend = fakeBackend({
      'GET /v1/passes': () => json(200, { passes, keepsPins }),
      'PUT /v1/passes/pass_test_new': () =>
        json(400, { error: 'invalid_body', message: 'body: Unrecognized key: "sealedPin"' }),
    });
    await open('list');
    await fillIn(PIN);
    await press('pass-save');
    await waitFor(() =>
      expect(screen.getByTestId('pass-problem')).toHaveTextContent(
        /^Not saved. Your backend needs an update first/,
      ),
    );
    expect(sent()).toHaveLength(1);
    expect(screen.queryByTestId('pass-pass_test_new')).toBeNull();
  });

  it('wants the lock on first, to keep one and to show one', async () => {
    await turnLockOff();
    passes = [{ ...card, sealedPin: await sealPin(PIN, card.id, await keyFrom(BITS)) }];
    await open('card');
    expect(screen.queryByTestId('pass-pin-show')).toBeNull();
    expect(screen.getByTestId('pass-pin-lock')).toBeTruthy();
    await press('pass-edit');
    expect(screen.getByTestId('pass-pin-blocked')).toHaveTextContent(/turn on the lock first/);
    expect(screen.queryByTestId('pass-pin')).toBeNull();
  });

  it('is for gift cards only, and is not lost when a card becomes something else', async () => {
    passes = [{ ...card, sealedPin: await sealPin(PIN, card.id, await keyFrom(BITS)) }];
    await open('card');
    await press('pass-edit');
    await press('pass-kind-loyalty');
    expect(screen.queryByTestId('pass-pin')).toBeNull();
    await press('pass-save');
    expect(screen.getByText('Only a gift card keeps a PIN. It would be lost.')).toBeTruthy();
    expect(sent('pass_gc')).toHaveLength(0);
  });
});

const keys = async () => {
  const { id, key } = await keyFrom(BITS);
  return { [id]: key };
};

describe('saving one', () => {
  it('shows the recovery code before the first one is saved, and sends it sealed', async () => {
    await open('list');
    await fillIn(PIN);
    // Masked, with an eye, and Android takes no pictures while it is open.
    expect(screen.getByTestId('pass-pin').props.secureTextEntry).toBe(true);
    await press('pass-pin-eye');
    expect(screen.getByTestId('pass-pin').props.secureTextEntry).toBe(false);
    expect(phone.hideFromPictures).toHaveBeenLastCalledWith(true);
    await press('pass-pin-eye');
    expect(phone.hideFromPictures).toHaveBeenLastCalledWith(false);

    await press('pass-save');
    expect(screen.getByText(/the PINs are gone for good/)).toBeTruthy();
    expect(sent()).toHaveLength(0);
    const code = screen.getByTestId('recovery-code').props.accessibilityLabel as string;
    expect(vault.has('passbook.passPins')).toBe(false);
    await press('recovery-kept');
    await waitFor(() => expect(sent()).toHaveLength(1));

    const { sealedPin } = sent()[0]!.body as Pass;
    expect(await openPin(sealedPin!, 'pass_test_new', await keyFrom(readCode(code)!))).toBe(PIN);
    // Neither the PIN nor the code went anywhere, and the phone keeps only the key.
    const out = JSON.stringify(backend.calls);
    for (const secret of [PIN, code, code.replaceAll(' ', '')]) {
      expect(out).not.toContain(secret);
      expect([...vault.values()].join()).not.toContain(secret);
    }
  });

  it('saves nothing when the code was closed, and keeps what was typed', async () => {
    await open('list');
    await fillIn(PIN);
    await press('pass-save');
    await act(async () => screen.getAllByLabelText('Close').at(-1)!.props.onPress?.());
    await fireEvent.press(screen.getAllByLabelText('Close').at(-1)!);
    await act(() => settle());
    expect(sent()).toHaveLength(0);
    expect(vault.has('passbook.passPins')).toBe(false);
    expect(screen.getByTestId('pass-pin').props.value).toBe(PIN);
  });

  it('asks for no code the second time, and refuses a PIN it cannot keep', async () => {
    vault.set('passbook.passPins', JSON.stringify({ use: 'ad4a1d4d', keys: await keys() }));
    await open('list');
    await fillIn('é1');
    await press('pass-save');
    expect(screen.getByText('Plain letters and digits, at most 32.')).toBeTruthy();
    await type('pass-pin', PIN);
    await press('pass-save');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(screen.queryByTestId('recovery-code')).toBeNull();
    expect(keyIdOf((sent()[0]!.body as Pass).sealedPin!)).toBe('ad4a1d4d');
  });

  it('asks for the code of the other phone rather than making a second one', async () => {
    passes = [{ ...card, sealedPin: await sealPin('0000', card.id, await keyFrom(BITS)) }];
    await open('list');
    await fillIn(PIN);
    await press('pass-save');
    expect(screen.queryByTestId('recovery-code')).toBeNull();
    await type('recovery-typed', writeCode(BITS));
    await press('recovery-check');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(keyIdOf((sent()[0]!.body as Pass).sealedPin!)).toBe('ad4a1d4d');
  });

  it('makes a new code for somebody who lost it, after saying what that means', async () => {
    passes = [{ ...card, sealedPin: await sealPin('0000', card.id, await keyFrom(BITS)) }];
    await open('list');
    await fillIn(PIN);
    await press('pass-save');
    await press('recovery-lost');
    expect(screen.getByText(/Those saved before can't be read any more/)).toBeTruthy();
    await press('recovery-start-over');
    await press('recovery-kept');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(keyIdOf((sent()[0]!.body as Pass).sealedPin!)).not.toBe('ad4a1d4d');
  });

  it('takes the PIN off a card', async () => {
    passes = [{ ...card, sealedPin: await sealPin(PIN, card.id, await keyFrom(BITS)) }];
    await open('card');
    await press('pass-edit');
    await press('pass-pin-remove');
    await press('pass-save');
    expect(sent('pass_gc')[0]!.body).toMatchObject({ sealedPin: null });
  });
});

describe('showing one', () => {
  beforeEach(async () => {
    vault.set('passbook.passPins', JSON.stringify({ use: 'ad4a1d4d', keys: await keys() }));
    passes = [{ ...card, sealedPin: await sealPin(PIN, card.id, await keyFrom(BITS)) }];
  });
  const text = () => screen.getByTestId('pass-pin-text');
  const show = async () => {
    await press('pass-pin-show');
    await unlock();
    await waitFor(() => expect(text()).toHaveTextContent(PIN));
  };

  it('asks for the lock each time, and Cancel goes back to the pass', async () => {
    await open('card');
    expect(text()).toHaveTextContent('••••');
    await press('pass-pin-show');
    expect(screen.getByText(/so nobody but you can see the card's/)).toBeTruthy();
    await press('lock-cancel');
    expect(screen.queryByTestId('lock')).toBeNull();
    expect(text()).toHaveTextContent('••••');
    expect(getLock().on).toBe(true);
    await show();
    await press('pass-pin-hide');
    expect(text()).toHaveTextContent('••••');
    await press('pass-pin-show');
    expect(screen.getByTestId('lock')).toBeTruthy();
    await unlock('9999');
    expect(text()).toHaveTextContent('••••');
  });

  it('takes no pictures while it shows, and hides when the app or the page is left', async () => {
    await open('card');
    await show();
    expect(phone.hideFromPictures).toHaveBeenLastCalledWith(true);
    await act(async () => toldApp.forEach((tell) => tell('background')));
    expect(text()).toHaveTextContent('••••');
    expect(phone.hideFromPictures).toHaveBeenLastCalledWith(false);
    await show();
    mockFocused = false;
    await screen.rerender(
      <>
        <PassDetailScreen now={NOW} />
        <LockHost />
      </>,
    );
    expect(text()).toHaveTextContent('••••');
    mockFocused = true;
    await screen.rerender(
      <>
        <PassDetailScreen now={NOW} />
        <LockHost />
      </>,
    );
    expect(text()).toHaveTextContent('••••');
  });

  it('hides by itself after 30 seconds', async () => {
    const timers = jest.spyOn(globalThis, 'setTimeout');
    await open('card');
    await show();
    // The newest one: a request to the backend waits as long.
    const [hide] = timers.mock.calls.findLast(([, ms]) => ms === 30_000)!;
    await act(async () => (hide as () => void)());
    expect(text()).toHaveTextContent('••••');
  });

  it('copies it marked as sensitive, for a minute', async () => {
    await open('card');
    await show();
    await press('pass-pin-copy');
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(PIN, { android: { isSensitive: true } });
    expect(phone.clearClipboard).toHaveBeenCalledWith(60_000);
  });

  it('asks for the recovery code once on another phone', async () => {
    vault.delete('passbook.passPins');
    await open('card');
    await press('pass-pin-show');
    await unlock();
    expect(screen.queryByTestId('recovery-lost')).toBeNull();
    await type('recovery-typed', writeCode(new Uint8Array(16)));
    await press('recovery-check');
    expect(screen.getByText("That isn't the code for this PIN. Check each letter.")).toBeTruthy();
    await type('recovery-typed', 'short');
    await press('recovery-check');
    expect(screen.getByText(/A code has 28 letters/)).toBeTruthy();
    await type('recovery-typed', writeCode(BITS).toLowerCase());
    await press('recovery-check');
    await waitFor(() => expect(text()).toHaveTextContent(PIN));
    await press('pass-pin-hide');
    await show();
  });

  it('says so when a PIN was changed on the backend', async () => {
    passes = [{ ...card, sealedPin: await sealPin(PIN, 'pass_other', await keyFrom(BITS)) }];
    await open('card');
    await press('pass-pin-show');
    await unlock();
    await waitFor(() =>
      expect(screen.getByTestId('pass-pin-note')).toHaveTextContent(/can't be read on this phone/),
    );
  });
});
