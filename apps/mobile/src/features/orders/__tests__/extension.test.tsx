import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import type { OrderKey } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { setFinance } from '../../../data/store';
import { goLive } from '../../transactions/__tests__/live';
import { downloadExtension, findExtensionFile } from '../extensionFile';
import { ExtensionScreen } from '../ExtensionScreen';
import { extensionLink } from '../orderKey';

jest.mock('expo-router', () => ({ router: {}, useLocalSearchParams: () => ({}) }));
jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('../extensionFile', () => ({
  findExtensionFile: jest.fn(),
  downloadExtension: jest.fn(),
}));

const found = findExtensionFile as jest.Mock;
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const shown = (id: string) => screen.getByTestId(id).props.children as string;
let backend: Awaited<ReturnType<typeof goLive>> | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  extensionLink.reset();
  found.mockResolvedValue('here');
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});

/** A stand-in Worker with one key at a time, like the real one. */
function keyWorker(start: OrderKey | null) {
  let key = start;
  let made = 0;
  return {
    use: () => {
      key = { ...key!, lastUsedAt: '2026-11-05T12:00:00.000Z' };
    },
    handlers: {
      'GET /v1/orders/key': () => json(200, { key }),
      'POST /v1/orders/key': () => {
        made += 1;
        key = { createdAt: '2026-11-05T11:59:00.000Z', lastUsedAt: null };
        return json(201, { key, token: `pbo_invented_key_number_${made}` });
      },
      'DELETE /v1/orders/key': () => {
        key = null;
        return json(200, { key });
      },
    },
  };
}

async function open(start: OrderKey | null = null) {
  const worker = keyWorker(start);
  backend = await goLive(createSampleData(), worker.handlers);
  await render(<ExtensionScreen />);
  await act(() => settle());
  return worker;
}

it('hands out the extension and a code, and notices when the code is used', async () => {
  // The page's own look at whether the code is in use, run by hand here.
  const looking = new Set<() => void>();
  const start = jest.spyOn(globalThis, 'setInterval').mockImplementation(((look: () => void) => {
    looking.add(look);
    return look;
  }) as never);
  const stop = jest
    .spyOn(globalThis, 'clearInterval')
    .mockImplementation(((look: () => void) => void looking.delete(look)) as never);
  try {
    const worker = await open();
    expect(looking.size).toBe(0);
    await press('extension-download');
    expect(downloadExtension).toHaveBeenCalledTimes(1);
    expect(shown('extension-address')).toBe('chrome://extensions');
    expect(screen.queryByTestId('extension-status')).toBeNull();

    await press('extension-make-code');
    await act(() => settle());
    expect(shown('extension-code')).toBe('https://api.demo.test/#pbo_invented_key_number_1');
    expect(shown('extension-status')).toBe('Code made Nov 5, not used yet');
    await press('extension-code-copy');
    await act(() => settle());
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
      'https://api.demo.test/#pbo_invented_key_number_1',
      { android: { isSensitive: true } },
    );

    expect(looking.size).toBe(1);
    worker.use();
    await act(async () => {
      for (const look of looking) look();
      await settle();
    });
    expect(shown('extension-status')).toBe('Connected, last used just now');
    // The code has done its work and is gone.
    expect(screen.queryByTestId('extension-code')).toBeNull();
    expect(looking.size).toBe(0);
  } finally {
    start.mockRestore();
    stop.mockRestore();
  }
});

const IN_USE: OrderKey = {
  createdAt: '2026-10-01T12:00:00.000Z',
  lastUsedAt: '2026-11-05T09:00:00.000Z',
};

it('asks before a new code takes the place of the one in use', async () => {
  await open(IN_USE);
  expect(shown('extension-status')).toBe('Connected, last used 3 h ago');
  await press('extension-make-code');
  expect(screen.getByText('Make a new code?')).toBeTruthy();
  expect(backend!.sent('POST /v1/orders/key')).toHaveLength(0);
  await press('extension-yes');
  await waitFor(() => expect(screen.getByTestId('extension-code')).toBeTruthy());
});

it('disconnects after asking', async () => {
  await open(IN_USE);
  await press('extension-disconnect');
  await press('extension-keep');
  expect(backend!.sent('DELETE /v1/orders/key')).toHaveLength(0);
  await press('extension-disconnect');
  await press('extension-yes');
  await waitFor(() => expect(screen.queryByTestId('extension-status')).toBeNull());
  expect(backend!.sent('DELETE /v1/orders/key')).toHaveLength(1);
  expect(screen.queryByTestId('extension-disconnect')).toBeNull();
});

it('on a phone, says where to set it up and can still disconnect it', async () => {
  found.mockResolvedValue('elsewhere');
  await open(IN_USE);
  expect(screen.getByTestId('extension-elsewhere')).toBeTruthy();
  expect(screen.queryByTestId('extension-make-code')).toBeNull();
  await press('extension-disconnect');
  await press('extension-yes');
  await waitFor(() => expect(backend!.sent('DELETE /v1/orders/key')).toHaveLength(1));
});

it('says when the website has no copy of the extension', async () => {
  found.mockResolvedValue('missing');
  await open();
  expect(screen.getByTestId('extension-missing')).toBeTruthy();
  expect(screen.queryByTestId('extension-download')).toBeNull();
});

it('says when the backend is from before the extension', async () => {
  backend = await goLive(createSampleData());
  await render(<ExtensionScreen />);
  await waitFor(() => expect(screen.getByTestId('extension-older')).toBeTruthy());
  expect(screen.queryByTestId('extension-make-code')).toBeNull();
});

it('says why a code could not be made', async () => {
  backend = await goLive(createSampleData(), {
    'GET /v1/orders/key': () => json(200, { key: null }),
    'POST /v1/orders/key': () => json(500, { error: 'internal', message: 'Something broke.' }),
  });
  await render(<ExtensionScreen />);
  await act(() => settle());
  await press('extension-make-code');
  await waitFor(() => expect(screen.getByTestId('extension-problem')).toBeTruthy());
  expect(screen.queryByTestId('extension-code')).toBeNull();
});

it('needs a backend first', async () => {
  setBackendConfigForTests({ url: '', token: '' });
  await render(<ExtensionScreen />);
  expect(screen.getByText('Set up the backend first')).toBeTruthy();
});
