import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FinanceDataset } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { vaultFileRequest } from '../../../features/vault/vaultApi';
import { BackendStatusBanner } from '../../../features/backend/BackendStatusBanner';
import { goTo } from '../../../navigation/navigate';
import { getFinance, setFinance } from '../../store';
import { api, fetchImageData } from '../client';
import {
  forgetBackendToken,
  getBackendConfig,
  saveBackendConfig,
  setBackendConfigForTests,
  setDeviceToken,
} from '../config';
import { resetSettingsSyncForTests } from '../settingsSync';
import { getBackendStatus, refreshDataset, resetBackendForTests, startBackend } from '../sync';
import { fakeBackend, json, settle, type Call } from './helpers';
import { CACHE_FILE, files, secrets } from './mocks';

/** Two-step sign-in, as every request meets it: which token goes out, and what the refusals do. */

jest.mock('expo-secure-store', () => require('./mocks').secureStoreMock);
jest.mock('expo-file-system', () => require('./mocks').fileSystemMock);
jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn() }));

const URL = 'https://a.demo.test';
const sample = createSampleData();
const mine: FinanceDataset = {
  ...sample,
  accounts: [{ ...sample.accounts[0]!, id: 'acc_mine', name: 'My Checking' }],
};
const names = () => getFinance().accounts.map((a) => a.name);
const sampleNames = sample.accounts.map((a) => a.name);

/** The Worker's rule, with the answers of backend/src/api/app.ts. */
let on = true;
let devices = new Set<string>();
const guard = (answer: (call: Call) => Response) => (call: Call) => {
  const token = call.token.replace('Bearer ', '');
  if (token === 'api-token')
    return on ? json(403, { error: 'code_needed', message: 'Update it first.' }) : answer(call);
  if (on && devices.has(token)) return answer(call);
  return json(401, { error: on ? 'signed_out' : 'unauthorized', message: '' });
};

let backend: ReturnType<typeof fakeBackend>;
const tokens = () => backend.calls.map((c) => c.token.replace('Bearer ', ''));

async function open(deviceToken?: string): Promise<void> {
  await AsyncStorage.setItem('passbook.backendUrl', URL);
  secrets.set('passbook.apiToken', 'api-token');
  if (deviceToken) secrets.set('passbook.deviceToken', deviceToken);
  await act(async () => {
    await startBackend();
  });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  secrets.clear();
  files.clear();
  resetBackendForTests();
  resetSettingsSyncForTests();
  setBackendConfigForTests({ url: '', token: '', deviceToken: '' });
  setFinance(createSampleData());
  on = true;
  devices = new Set(['pbd_mine']);
  backend = fakeBackend({
    'GET /v1/dataset': guard(() => json(200, mine)),
    'GET /v1/receipts/r1/image': guard(() => new Response('x', { status: 200 })),
    'GET /v1/tags': guard(() => json(200, [])),
    'POST /v1/tags': guard((call) => json(201, call.body)),
  });
});
afterEach(() => backend.restore());

it('sends this device’s own token with everything once there is one', async () => {
  await open('pbd_mine');
  expect(names()).toEqual(['My Checking']);
  await fetchImageData('/v1/receipts/r1/image');
  await api('POST', '/v1/tags', { name: 'Trip' });
  expect(new Set(tokens())).toEqual(new Set(['pbd_mine']));
  expect(vaultFileRequest('f1').headers.authorization).toBe('Bearer pbd_mine');
});

it('asks for a code where only the API token is there, and keeps the saved copy on screen', async () => {
  on = false;
  await open();
  expect(names()).toEqual(['My Checking']);
  const { scope } = getBackendConfig();
  // Turned on from another phone, while this one was closed.
  on = true;
  await act(async () => {
    await refreshDataset({ quiet: true });
  });
  expect(getBackendStatus()).toMatchObject({ needsCode: true, mode: 'live' });
  expect(getBackendStatus().error).toContain('this device needs a code');
  expect(names()).toEqual(['My Checking']);

  await render(<BackendStatusBanner />);
  await fireEvent.press(screen.getByTestId('backend-needs-code'));
  expect(goTo).toHaveBeenCalledWith('/settings/backend');
  await fireEvent.press(screen.getByLabelText('Close'));
  await act(() => api('GET', '/v1/tags').catch(() => {}));
  expect(screen.queryByTestId('backend-error')).toBeNull();

  // With its own token it is the same backend: nothing starts over.
  await act(async () => {
    await setDeviceToken('pbd_mine');
    await refreshDataset();
  });
  expect(getBackendStatus()).toMatchObject({ needsCode: false, error: null });
  expect(screen.queryByTestId('backend-error')).toBeNull();
  expect(getBackendConfig().scope).toBe(scope);
  expect(secrets.get('passbook.deviceToken')).toBe('pbd_mine');
});

it('goes back to the API token by itself when two-step sign-in was turned off elsewhere', async () => {
  await open('pbd_mine');
  const { scope } = getBackendConfig();
  on = false;
  devices.clear();
  const sent = backend.calls.length;
  // A change is sent once more, whole, and not lost.
  expect(await act(() => api('POST', '/v1/tags', { name: 'Trip' }))).toEqual({ name: 'Trip' });
  expect(tokens().slice(sent)).toEqual(['pbd_mine', 'api-token']);
  expect(getBackendConfig()).toMatchObject({ scope, token: 'api-token', deviceToken: '' });
  expect(secrets.has('passbook.deviceToken')).toBe(false);
  expect(names()).toEqual(['My Checking']);
});

it('takes the copy of your data off a device that was signed out, and asks it for a code', async () => {
  await open('pbd_mine');
  expect(files.has(CACHE_FILE)).toBe(true);
  devices.clear();
  await act(async () => {
    await refreshDataset();
    await settle();
  });
  expect(names()).toEqual(sampleNames);
  expect(files.has(CACHE_FILE)).toBe(false);
  expect(secrets.has('passbook.deviceToken')).toBe(false);
  // The address and the API token stay, so that a code is all it takes.
  expect(getBackendConfig()).toMatchObject({ url: URL, token: 'api-token', deviceToken: '' });
  expect(getBackendStatus()).toMatchObject({ mode: 'sample', needsCode: true });
});

it('forgets it with the API token, and with another address', async () => {
  await open('pbd_mine');
  await act(() => saveBackendConfig({ url: URL, token: 'api-token' }));
  expect(getBackendConfig().deviceToken).toBe('pbd_mine');
  await act(() => saveBackendConfig({ url: 'https://b.demo.test', token: 'api-token' }));
  expect(getBackendConfig().deviceToken).toBe('');
  expect(secrets.has('passbook.deviceToken')).toBe(false);
  await act(async () => {
    await setDeviceToken('pbd_mine');
    await forgetBackendToken();
  });
  expect(getBackendConfig()).toMatchObject({ token: '', deviceToken: '' });
  expect(secrets.size).toBe(0);
});
