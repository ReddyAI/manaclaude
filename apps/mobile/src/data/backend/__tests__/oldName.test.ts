import AsyncStorage from '@react-native-async-storage/async-storage';
import { getBackendConfig, isBackendReady, loadBackendConfig } from '../config';
import { readCachedDataset } from '../datasetCache';
import { moveFromOldName } from '../oldName';
import { files, secrets } from './mocks';

jest.mock('expo-secure-store', () => jest.requireActual('./mocks').secureStoreMock);
jest.mock('expo-file-system', () => jest.requireActual('./mocks').fileSystemMock);

/** What the app left on a phone under its old name. */
async function beforeTheRename() {
  await AsyncStorage.setItem('billionaire.backendUrl', 'https://worker.example');
  await AsyncStorage.setItem('billionaire.backendScope', 'scope-1');
  await AsyncStorage.setItem('billionaire.pendingSettings', '{"scope":"scope-1","patch":{}}');
  await AsyncStorage.setItem('mana.settings.v1', '{"look":"warm"}');
  secrets.set('billionaire.apiToken', 'token-1');
  files.set(
    '/doc/billionaire-dataset.json',
    JSON.stringify({ scope: 'scope-1', data: { accounts: [] }, savedAt: '2026-12-01T00:00:00Z' }),
  );
}

beforeEach(async () => {
  await AsyncStorage.clear();
  secrets.clear();
  files.clear();
});

it('keeps the connection, waiting changes and saved copy through the rename', async () => {
  await beforeTheRename();
  await moveFromOldName();
  await loadBackendConfig();
  expect(getBackendConfig()).toMatchObject({
    url: 'https://worker.example',
    token: 'token-1',
    scope: 'scope-1',
  });
  expect(isBackendReady()).toBe(true);
  expect(await AsyncStorage.getItem('passbook.pendingSettings')).toContain('scope-1');
  expect((await readCachedDataset('scope-1'))?.savedAt).toBe('2026-12-01T00:00:00Z');

  // Nothing is left under the old name, and what never had it is untouched.
  expect((await AsyncStorage.getAllKeys()).filter((k) => k.includes('billionaire'))).toEqual([]);
  expect(await AsyncStorage.getItem('mana.settings.v1')).toBe('{"look":"warm"}');
  expect([...secrets.keys()]).toEqual(['passbook.apiToken']);
  expect([...files.keys()]).toEqual(['/doc/passbook-dataset.json']);
});

it('does not put an old value over a newer one', async () => {
  await beforeTheRename();
  await AsyncStorage.setItem('passbook.backendUrl', 'https://new.example');
  secrets.set('passbook.apiToken', 'token-2');
  await moveFromOldName();
  await loadBackendConfig();
  expect(getBackendConfig()).toMatchObject({ url: 'https://new.example', token: 'token-2' });
});

it('makes room first when the browser is too full to hold the copy twice', async () => {
  await AsyncStorage.setItem('billionaire.dataset.v1', 'a large copy');
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('QuotaExceededError'));
  await moveFromOldName();
  expect(await AsyncStorage.getItem('passbook.dataset.v1')).toBe('a large copy');
  expect(await AsyncStorage.getItem('billionaire.dataset.v1')).toBeNull();
});
