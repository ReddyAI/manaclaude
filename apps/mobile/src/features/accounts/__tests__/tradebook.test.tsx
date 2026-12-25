import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { ZerodhaTradebookPreview } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { setFinance } from '../../../data/store';
import { goLive } from '../../transactions/__tests__/live';
import { AccountDetailScreen } from '../AccountDetailScreen';
import { isTradebookAccount, tradebookErrorText } from '../tradebook';
import { BackendError } from '../../../data/backend/client';
import { renderScreen } from '../../planning/__tests__/helpers';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => mockParams,
}));
let mockParams: { id?: string } = {};
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = false;
    create() {}
    write() {}
    delete() {}
    async text() {
      return '';
    }
  },
  Paths: { document: '/doc' },
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({
    canceled: false,
    assets: [{ uri: 'file:///cache/tradebook.csv', name: 'tradebook.csv', size: 1200 }],
  })),
}));
/** The fields each multipart form was made with, to see the preview token go with the commit. */
const mockForms: Record<string, string | undefined>[] = [];
jest.mock('../../../data/backend/upload', () => ({
  ...jest.requireActual('../../../data/backend/upload'),
  fileForm: jest.fn(async (_uri: string, _name: string, _type: string, fields = {}) => {
    mockForms.push(fields as Record<string, string | undefined>);
    return new FormData();
  }),
}));

/** All data is invented. */
const data = createSampleData();
const demat = data.accounts.find((a) => a.id === 'acc_demat')!;
const TOKEN = 'f'.repeat(64);
const preview: ZerodhaTradebookPreview = {
  rows: 3,
  duplicates: 1,
  added: 2,
  warnings: [],
  previewToken: TOKEN,
  examples: [
    {
      date: '2026-10-01',
      symbol: 'INFY',
      type: 'buy',
      quantity: '5',
      price: '1500',
      amount: -7500_00,
    },
    {
      date: '2026-10-02',
      symbol: 'TCS',
      type: 'sell',
      quantity: '1',
      price: '4000',
      amount: 4000_00,
    },
  ],
};
const PREVIEW = 'POST /v1/accounts/acc_demat/zerodha-tradebook/preview';
const COMMIT = 'POST /v1/accounts/acc_demat/zerodha-tradebook/commit';

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
afterEach(() => {
  backend?.restore();
  backend = undefined;
  mockForms.length = 0;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});

async function openSheet(handlers: Parameters<typeof goLive>[1]) {
  backend = await goLive(data, handlers);
  mockParams = { id: 'acc_demat' };
  await renderScreen(<AccountDetailScreen />);
  await act(async () => {
    fireEvent.press(screen.getByTestId('account-tradebook'));
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('tradebook-choose'));
  });
  await waitFor(() => expect(screen.getByTestId('tradebook-counts')).toBeTruthy());
}

describe('past Zerodha trades', () => {
  it('is offered only on an INR brokerage account linked through Kite', () => {
    expect(isTradebookAccount(demat, data.connections)).toBe(true);
    expect(isTradebookAccount({ ...demat, currency: 'USD' }, data.connections)).toBe(false);
    expect(isTradebookAccount({ ...demat, connectionId: null }, data.connections)).toBe(false);
    const nre = data.accounts.find((a) => a.id === 'acc_nre')!;
    expect(isTradebookAccount(nre, data.connections)).toBe(false);
  });

  it('previews first, then sends the same file with the preview token', async () => {
    await openSheet({
      [PREVIEW]: () => json(200, preview),
      [COMMIT]: () => json(200, { rows: 3, duplicates: 1, added: 2, warnings: [] }),
    });
    expect(screen.getByTestId('tradebook-counts').props.children).toBe(
      '3 rows read: 2 trades to add, 1 was already on your backend.',
    );
    expect(screen.getByTestId('tradebook-examples')).toBeTruthy();
    expect(backend!.sent(COMMIT)).toHaveLength(0);
    await act(async () => {
      fireEvent.press(screen.getByTestId('tradebook-save'));
    });
    await waitFor(() => expect(screen.getByTestId('tradebook-saved')).toBeTruthy());
    expect(backend!.sent(COMMIT)).toHaveLength(1);
    expect(mockForms).toEqual([{ previewToken: undefined }, { previewToken: TOKEN }]);
  });

  it('previews again after a lost answer, and never saves twice by itself', async () => {
    let previews = 0;
    await openSheet({
      [PREVIEW]: () => {
        previews += 1;
        return json(
          200,
          previews === 1 ? preview : { ...preview, duplicates: 3, added: 0, examples: [] },
        );
      },
      [COMMIT]: () => json(503, { error: 'unavailable', message: 'Try later.' }),
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('tradebook-save'));
    });
    await waitFor(() => expect(screen.getByTestId('tradebook-nothing')).toBeTruthy());
    expect(screen.getByTestId('tradebook-notice')).toBeTruthy();
    expect(backend!.sent(COMMIT)).toHaveLength(1);
    expect(screen.queryByTestId('tradebook-save')).toBeNull();
  });

  it('previews again when the history changed', async () => {
    let previews = 0;
    await openSheet({
      [PREVIEW]: () => {
        previews += 1;
        return json(200, preview);
      },
      [COMMIT]: () =>
        json(409, {
          error: 'tradebook_changed',
          message: 'The file or investment history changed.',
        }),
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('tradebook-save'));
    });
    await waitFor(() => expect(previews).toBe(2));
    expect(screen.getByTestId('tradebook-save')).toBeTruthy();
  });

  it('says plainly when a trade conflicts', async () => {
    await openSheet({
      [PREVIEW]: () => json(200, preview),
      [COMMIT]: () => json(409, { error: 'trade_conflict', message: 'Review overlapping trades.' }),
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('tradebook-save'));
    });
    await waitFor(() =>
      expect(screen.getByTestId('tradebook-problem').props.children).toMatch(/disagrees/),
    );
  });

  it('explains a refused file', () => {
    const text = tradebookErrorText(
      new BackendError(400, 'invalid_tradebook', 'Use a nonempty CSV up to 2 MB.'),
    );
    expect(text).toMatch(/Zerodha Console/);
  });
});
