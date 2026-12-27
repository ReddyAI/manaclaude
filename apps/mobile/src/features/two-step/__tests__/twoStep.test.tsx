import type { TwoStepStatus } from '@manaclaude/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { fakeBackend, json, settle, type Call } from '../../../data/backend/__tests__/helpers';
import { secrets } from '../../../data/backend/__tests__/mocks';
import { getBackendConfig, setBackendConfigForTests } from '../../../data/backend/config';
import { getBackendStatus, setBackendStatus } from '../../../data/backend/status';
import { confirmOwner } from '../../lock/lock';
import { BackendSection } from '../../settings/sections/BackendSection';
import { TwoStepSection } from '../../settings/sections/TwoStepSection';
import { twoStep } from '../twoStepApi';

/** Settings, Two-step sign-in, and the code where a device connects. */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual('../../../data/backend/__tests__/mocks').secureStoreMock,
);
jest.mock('../../../data/backend/sync', () => ({
  ...jest.requireActual('../../../data/backend/sync'),
  refreshDataset: jest.fn(async () => true),
}));
jest.mock('../../lock/lock', () => ({
  ...jest.requireActual('../../lock/lock'),
  confirmOwner: jest.fn(async () => true),
}));

const KEY = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const CODES = Array.from({ length: 10 }, (_, i) => `KQXM-TRWB-HDP${'ABCDEFGHJK'[i]}`);
const AT = '2026-12-27T15:00:00.000Z';
const OFF: TwoStepStatus = { on: false, since: null, backupCodesLeft: 0, devices: [] };
const device = (id: string, name: string, current = false) => ({
  id,
  name,
  connectedAt: AT,
  lastUsedAt: AT,
  current,
});
const ON: TwoStepStatus = {
  on: true,
  since: AT,
  backupCodesLeft: 10,
  devices: [device('dev_1', 'Pixel 9', true), device('dev_2', 'Chrome on Windows')],
};

let state: TwoStepStatus;
let backend: ReturnType<typeof fakeBackend>;
const right = (call: Call) => (call.body as { code: string }).code === '123456';
const wrong = () => json(403, { error: 'wrong_code', message: "That code isn't right." });

function answers() {
  return fakeBackend({
    'GET /v1/two-step': () => json(200, state),
    'POST /v1/two-step/setup': () =>
      json(201, {
        key: KEY,
        uri: `otpauth://totp/Passbook:owner?secret=${KEY}&issuer=Passbook`,
      }),
    'POST /v1/two-step/on': (call) => {
      if (!right(call)) return wrong();
      state = ON;
      return json(200, { token: 'pbd_mine', backupCodes: CODES, status: state });
    },
    'POST /v1/two-step/off': (call) => {
      if (!right(call)) return wrong();
      state = OFF;
      return json(200, state);
    },
    'POST /v1/two-step/backup-codes': (call) =>
      right(call)
        ? json(200, { backupCodes: [...CODES].reverse(), status: { ...ON, backupCodesLeft: 10 } })
        : wrong(),
    'DELETE /v1/two-step/devices/dev_2': () => {
      state = { ...ON, devices: [ON.devices[0]!] };
      return json(200, state);
    },
    'DELETE /v1/two-step/devices/this': () => json(200, OFF),
    'GET /v1/link/options': (call) =>
      call.token === 'Bearer api-token'
        ? json(403, { error: 'code_needed', message: 'Update it first.' })
        : json(401, { error: 'unauthorized', message: '' }),
    'POST /v1/two-step/connect': (call) => {
      const { code } = call.body as { code: string };
      return code === '123456' || code === 'KQXM TRWB HDPA'
        ? json(201, { token: 'pbd_new' })
        : wrong();
    },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  secrets.clear();
  state = OFF;
  twoStep.reset();
  setBackendConfigForTests({ url: 'https://a.demo.test', token: 'api-token', deviceToken: '' });
  backend = answers();
});
afterEach(() => {
  backend.restore();
  setBackendStatus({ needsCode: false, error: null });
  setBackendConfigForTests({ url: '', token: '', deviceToken: '' });
});

const page = async () => {
  await render(<TwoStepSection />);
  await act(() => settle());
};
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const flip = (on: boolean) => fireEvent(screen.getByTestId('switch-two-step'), 'valueChange', on);
const type = (code: string) => fireEvent.changeText(screen.getByTestId('two-step-code'), code);

describe('Settings, Two-step sign-in', () => {
  it('is on only after a right code, and then shows ten backup codes once', async () => {
    await page();
    await flip(true);
    await waitFor(() => expect(screen.getByTestId('two-step-qr')).toBeTruthy());
    expect(screen.getByTestId('two-step-key').props.accessibilityLabel).toBe(KEY);
    // Only the app's own code will do here: there are no backup codes yet.
    expect(screen.queryByTestId('two-step-other-code')).toBeNull();

    await type('000000');
    await press('two-step-go');
    await waitFor(() => expect(screen.getByText("That code isn't right.")).toBeTruthy());
    expect(getBackendConfig().deviceToken).toBe('');
    expect(screen.getByTestId('switch-two-step')).not.toBeChecked();

    await type(' 123456 ');
    await press('two-step-go');
    await waitFor(() => expect(screen.getByTestId('two-step-codes')).toBeTruthy());
    expect(backend.sent('POST /v1/two-step/on').at(-1)!.body).toMatchObject({ code: '123456' });
    for (const code of CODES) expect(screen.getByText(code)).toBeTruthy();
    // From here on this phone sends its own token, and keeps it.
    expect(getBackendConfig()).toMatchObject({ token: 'api-token', deviceToken: 'pbd_mine' });
    expect(secrets.get('passbook.deviceToken')).toBe('pbd_mine');
    await press('two-step-codes-kept');
    expect(screen.getByTestId('switch-two-step')).toBeChecked();
  });

  it('asks for the finger or the PIN before it is set up', async () => {
    jest.mocked(confirmOwner).mockResolvedValueOnce(false);
    await page();
    await flip(true);
    await act(() => settle());
    expect(backend.sent('POST /v1/two-step/setup')).toHaveLength(0);
    expect(screen.queryByTestId('two-step-sheet')).toBeNull();
  });

  it('lists the devices and signs one out', async () => {
    state = ON;
    await page();
    expect(screen.getByTestId('two-step-device-dev_1')).toHaveTextContent(/Pixel 9.*This one/);
    // This one leaves with "Forget token", so that nobody locks themselves out by mistake.
    expect(screen.queryByTestId('two-step-out-dev_1')).toBeNull();
    await press('two-step-out-dev_2');
    await press('two-step-sign-out');
    await waitFor(() => expect(screen.queryByTestId('two-step-device-dev_2')).toBeNull());
    expect(screen.getByTestId('two-step-device-dev_1')).toBeTruthy();
  });

  it('makes new backup codes for a code', async () => {
    state = { ...ON, backupCodesLeft: 2 };
    await page();
    expect(screen.getByTestId('two-step-codes-left')).toHaveTextContent(/^2 of 10 left/);
    await press('two-step-new-codes');
    await type('123456');
    await press('two-step-go');
    await waitFor(() => expect(screen.getByTestId('two-step-codes')).toBeTruthy());
    await press('two-step-codes-kept');
    expect(screen.getByTestId('two-step-codes-left')).toHaveTextContent(/^10 of 10 left/);
  });

  it('is turned off with a code, and this phone sends the API token again', async () => {
    state = ON;
    setBackendConfigForTests({ deviceToken: 'pbd_mine' });
    await page();
    await flip(false);
    await type('000000');
    await press('two-step-go');
    await waitFor(() => expect(screen.getByText("That code isn't right.")).toBeTruthy());
    expect(getBackendConfig().deviceToken).toBe('pbd_mine');
    await type('123456');
    await press('two-step-go');
    await waitFor(() => expect(getBackendConfig().deviceToken).toBe(''));
    expect(screen.getByTestId('switch-two-step')).not.toBeChecked();
    expect(screen.queryByTestId('two-step-devices')).toBeNull();
  });

  it('says so on a backend from before it', async () => {
    backend.restore();
    backend = fakeBackend({});
    await page();
    expect(screen.getByTestId('two-step-older')).toHaveTextContent(/needs an update first/);
    expect(screen.queryByTestId('switch-two-step')).toBeNull();
  });
});

describe('connecting a device', () => {
  const connect = async () => {
    await render(<BackendSection />);
    await fireEvent.changeText(screen.getByTestId('backend-url'), 'https://b.demo.test');
    await fireEvent.changeText(screen.getByTestId('backend-token'), 'api-token');
    expect(screen.queryByTestId('two-step-code')).toBeNull();
    await press('backend-save');
    await waitFor(() => expect(screen.getByTestId('two-step-code')).toBeTruthy());
  };

  it('asks a new phone for a code, once the address and the token are right', async () => {
    await connect();
    expect(screen.getByText(/^Two-step sign-in is on/)).toBeTruthy();
    await press('backend-save');
    await waitFor(() => expect(screen.getByText('Type the code first.')).toBeTruthy());
    // Nothing is saved before the code.
    expect(getBackendConfig().url).toBe('https://a.demo.test');
    await type('000000');
    await press('backend-save');
    await waitFor(() => expect(screen.getByText("That code isn't right.")).toBeTruthy());
    await type('123456');
    await press('backend-save');
    await waitFor(() => expect(getBackendConfig().deviceToken).toBe('pbd_new'));
    expect(getBackendConfig()).toMatchObject({ url: 'https://b.demo.test', token: 'api-token' });
    expect(screen.queryByTestId('two-step-code')).toBeNull();
    const sent = backend.sent('POST /v1/two-step/connect').at(-1)!;
    expect(sent.token).toBe('Bearer api-token');
    expect((sent.body as { deviceName: string }).deviceName).not.toBe('');
  });

  it('takes a backup code instead', async () => {
    await connect();
    await press('two-step-other-code');
    expect(screen.getByTestId('two-step-code').props.keyboardType).toBe('default');
    await type('KQXM TRWB HDPA');
    await press('backend-save');
    await waitFor(() => expect(getBackendConfig().deviceToken).toBe('pbd_new'));
  });

  it('shows the field at once where the backend already asked for a code', async () => {
    const { scope } = getBackendConfig();
    setBackendStatus({ needsCode: true, error: 'It needs a code.' });
    await render(<BackendSection />);
    // This page says it, so the strip over it goes.
    expect(getBackendStatus().error).toBeNull();
    await type('123456');
    await press('backend-save');
    await waitFor(() => expect(getBackendConfig().deviceToken).toBe('pbd_new'));
    // The same backend: what is on screen stays.
    expect(getBackendConfig().scope).toBe(scope);
  });

  it('leaves the list of devices when its token is forgotten', async () => {
    setBackendConfigForTests({ deviceToken: 'pbd_mine' });
    await render(<BackendSection />);
    await fireEvent.press(screen.getByText('Forget token'));
    await waitFor(() => expect(getBackendConfig().token).toBe(''));
    const left = backend.sent('DELETE /v1/two-step/devices/this');
    expect(left.map((c) => c.token)).toEqual(['Bearer pbd_mine']);
  });
});
