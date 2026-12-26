import type { FinanceDataset } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { act } from '@testing-library/react-native';
import { getFinance, setFinance, updateFinance } from '../../store';
import { api } from '../client';
import { setBackendConfigForTests } from '../config';
import { resetSettingsSyncForTests } from '../settingsSync';
import {
  getBackendStatus,
  persist,
  refreshDataset,
  reportBackendError,
  resetBackendForTests,
} from '../sync';
import { fakeBackend, held, json, settle, type Held } from './helpers';

jest.mock('expo-secure-store', () => require('./mocks').secureStoreMock);
jest.mock('expo-file-system', () => require('./mocks').fileSystemMock);

/** The same data, told apart by the name of the first transaction. */
const named = (name: string): FinanceDataset => {
  const data = createSampleData();
  return { ...data, transactions: [{ ...data.transactions[0]!, name }] };
};
const shown = () => getFinance().transactions[0]!.name;

let backend: ReturnType<typeof fakeBackend>;
let loads: Held[] = [];
const LOAD = 'GET /v1/dataset';
const SAVE = 'PATCH /v1/transactions/x';
const answer = (i: number, name: string) =>
  act(async () => {
    loads[i]!.release(200, named(name));
    await settle();
  });

/** The backend's data on screen, and from now on each load waits for the test. */
beforeEach(async () => {
  resetBackendForTests();
  resetSettingsSyncForTests();
  setFinance(createSampleData());
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  backend = fakeBackend({ [LOAD]: () => json(200, named('Old')) });
  await act(async () => void (await refreshDataset()));
  backend.restore();
  loads = [];
  backend = fakeBackend({
    [LOAD]: () => {
      const load = held();
      loads.push(load);
      return load.promise;
    },
    [SAVE]: () => json(200, {}),
    'POST /v1/connections/bank/sync': () => json(200, { more: true }),
  });
});
afterEach(() => {
  backend.restore();
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

/** You rename it: the screen shows that at once, and the backend is told. */
const rename = (name: string) =>
  act(async () => {
    const before = getFinance();
    updateFinance((d) => ({
      ...d,
      transactions: d.transactions.map((t, i) => (i === 0 ? { ...t, name } : t)),
    }));
    await persist('name', before, () => api('PATCH', '/v1/transactions/x', { name }));
  });

describe('a load that a change of yours crossed', () => {
  it('is not shown, and starts again', async () => {
    const loading = refreshDataset();
    await rename('Mine');
    // What the backend read before the change reached it.
    await answer(0, 'Old');
    expect(shown()).toBe('Mine');
    expect(getBackendStatus()).toMatchObject({ loading: true });
    expect(loads).toHaveLength(2);
    await answer(1, 'Mine, and more');
    expect(await loading).toBe(true);
    expect(shown()).toBe('Mine, and more');
    expect(getBackendStatus()).toMatchObject({ loading: false, error: null });
  });

  it('waits for a change that is still on its way', async () => {
    const slow = held();
    backend.restore();
    backend = fakeBackend({
      [LOAD]: () => {
        const load = held();
        loads.push(load);
        return load.promise;
      },
      [SAVE]: () => slow.promise,
    });
    const saving = rename('Mine');
    const loading = refreshDataset();
    await answer(0, 'Old');
    expect(loads).toHaveLength(1);
    expect(shown()).toBe('Mine');
    await act(async () => {
      slow.release(200, {});
      await settle();
    });
    await saving;
    expect(loads).toHaveLength(2);
    await answer(1, 'Mine');
    expect(await loading).toBe(true);
  });

  it('is left for later when you keep changing things, with your changes on screen', async () => {
    const loading = refreshDataset();
    for (const [i, name] of ['One', 'Two', 'Three'].entries()) {
      await rename(name);
      await answer(i, 'Old');
    }
    expect(await loading).toBe(false);
    expect(loads).toHaveLength(3);
    expect(shown()).toBe('Three');
    expect(getBackendStatus()).toMatchObject({ loading: false, error: null });
  });

  it('is no matter for what changes nothing on screen, such as a bank sync', async () => {
    const loading = refreshDataset();
    await act(async () => void (await api('POST', '/v1/connections/bank/sync')));
    await answer(0, 'New');
    expect(await loading).toBe(true);
    expect(loads).toHaveLength(1);
    expect(shown()).toBe('New');
  });

  it('is shown over the sample data, whatever you did there', async () => {
    resetBackendForTests();
    const loading = refreshDataset();
    await rename('Sample');
    await answer(0, 'Yours');
    expect(await loading).toBe(true);
    expect(shown()).toBe('Yours');
  });
});

describe('a load nobody asked for', () => {
  const fail = (i: number) =>
    act(async () => {
      loads[i]!.fail();
      await settle();
    });

  it('says nothing when it fails', async () => {
    const loading = refreshDataset({ quiet: true });
    await fail(0);
    expect(await loading).toBe(false);
    expect(getBackendStatus()).toMatchObject({ loading: false, error: null });
    expect(shown()).toBe('Old');
  });

  it('does when you ask for one before it is done', async () => {
    const loading = refreshDataset({ quiet: true });
    expect(refreshDataset()).toBe(refreshDataset());
    await fail(0);
    await loading;
    expect(loads).toHaveLength(1);
    expect(getBackendStatus().error).toMatch(/can't be reached/);
  });

  it('leaves what could not be saved on screen, and takes its own kind away', async () => {
    reportBackendError('Not saved (name).');
    let loading = refreshDataset({ quiet: true });
    await answer(0, 'New');
    await loading;
    expect(getBackendStatus().error).toBe('Not saved (name).');

    loading = refreshDataset();
    await fail(1);
    await loading;
    expect(getBackendStatus().error).toMatch(/can't be reached/);
    loading = refreshDataset({ quiet: true });
    await answer(2, 'Newer');
    await loading;
    expect(getBackendStatus().error).toBeNull();
  });
});
