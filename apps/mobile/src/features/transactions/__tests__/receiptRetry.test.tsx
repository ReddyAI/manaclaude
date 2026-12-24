import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { FinanceDataset, Receipt } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { setFinance } from '../../../data/store';
import { releaseReplaced } from '../actions';
import { ReceiptRetryButton } from '../ReceiptRetryButton';
import { isUnreadReceipt } from '../receiptRetry';
import { goLive } from './live';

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
  Directory: class {},
  Paths: { document: '/doc' },
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

/** All data is invented. A receipt the Worker stored but could not read. */
function withUnread(): { data: FinanceDataset; unread: Receipt } {
  const d = createSampleData();
  const unread: Receipt = {
    ...d.receipts[0]!,
    id: 'rcp_unread',
    r2Key: 'receipts/rcp_unread.jpg',
    merchant: null,
    date: null,
    total: null,
    subtotal: null,
    tax: null,
    tip: null,
    currency: null,
    aiConfidence: null,
    lineItems: [],
    matchedTransactionId: null,
    status: 'failed',
    localUri: null,
  };
  return { data: { ...d, receipts: [...d.receipts, unread] }, unread };
}
const { data, unread } = withUnread();
const read: Receipt = {
  ...unread,
  merchant: 'Corner Bakery',
  date: '2026-11-20',
  total: 8_50,
  currency: 'USD',
  aiConfidence: 0.9,
  status: 'needs_review',
};
const RETRY = 'POST /v1/receipts/rcp_unread/retry';

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

describe('isUnreadReceipt', () => {
  it('is true only for a receipt on the backend with no details at all', () => {
    expect(isUnreadReceipt(unread)).toBe(true);
    expect(isUnreadReceipt({ ...unread, status: 'matched' })).toBe(true);
    expect(isUnreadReceipt({ ...unread, status: 'processing' })).toBe(false);
    expect(isUnreadReceipt({ ...unread, merchant: 'Shop' })).toBe(false);
    expect(isUnreadReceipt({ ...unread, tip: 0 })).toBe(false);
    expect(
      isUnreadReceipt({
        ...unread,
        lineItems: [
          { id: 'li', description: 'Bread', amount: 300, quantity: '1', categoryId: null },
        ],
      }),
    ).toBe(false);
    expect(isUnreadReceipt({ ...unread, r2Key: 'pending-upload/rcp_unread.jpg' })).toBe(false);
  });
});

describe('Read again', () => {
  it('asks the backend once, shows what it read and loads the data again', async () => {
    backend = await goLive(data, {
      [RETRY]: () => json(200, { receipt: read, match: null, candidates: [] }),
    });
    await render(<ReceiptRetryButton receipt={unread} />);
    const loads = backend.sent('GET /v1/dataset').length;
    await act(async () => {
      fireEvent.press(screen.getByTestId('receipt-retry-button'));
      fireEvent.press(screen.getByTestId('receipt-retry-button'));
    });
    await waitFor(() => expect(screen.getByTestId('receipt-retry-read')).toBeTruthy());
    expect(backend.sent(RETRY)).toHaveLength(1);
    expect(backend.sent(RETRY)[0]!.body).toBeUndefined();
    expect(screen.getByText('Read: Corner Bakery.')).toBeTruthy();
    await waitFor(() => expect(backend!.sent('GET /v1/dataset').length).toBe(loads + 1));
  });

  it('says when the backend is already reading it', async () => {
    backend = await goLive(data, {
      [RETRY]: () => json(409, { error: 'receipt_scan_unavailable', message: 'In progress.' }),
    });
    await render(<ReceiptRetryButton receipt={unread} />);
    await press('receipt-retry-button');
    await waitFor(() => expect(screen.getByTestId('receipt-retry-refused')).toBeTruthy());
    expect(screen.getByText(/already reading this receipt/)).toBeTruthy();
  });

  it('says when AI cannot be reached', async () => {
    backend = await goLive(data, {
      [RETRY]: () => json(503, { error: 'ai_unavailable', message: 'Provider failed.' }),
    });
    await render(<ReceiptRetryButton receipt={unread} />);
    await press('receipt-retry-button');
    await waitFor(() =>
      expect(
        screen.getByText(
          'The AI could not be reached, so the receipt was not read. Try again later.',
        ),
      ).toBeTruthy(),
    );
  });

  it('is not shown for a receipt that has details', async () => {
    backend = await goLive(data);
    await render(<ReceiptRetryButton receipt={read} />);
    expect(screen.queryByTestId('receipt-retry-button')).toBeNull();
  });
});

describe('a replaced receipt', () => {
  it('goes back to needs review with no transaction', () => {
    const old: Receipt = {
      ...read,
      id: 'rcp_old',
      matchedTransactionId: 'txn_1',
      status: 'matched',
    };
    const kept: Receipt = {
      ...read,
      id: 'rcp_kept',
      matchedTransactionId: 'txn_1',
      status: 'matched',
    };
    const other: Receipt = {
      ...read,
      id: 'rcp_other',
      matchedTransactionId: 'txn_2',
      status: 'matched',
    };
    const out = releaseReplaced([old, kept, other], kept, '2026-12-13T00:00:00.000Z');
    expect(out[0]).toMatchObject({
      id: 'rcp_old',
      matchedTransactionId: null,
      status: 'needs_review',
    });
    expect(out[1]).toBe(kept);
    expect(out[2]).toBe(other);
  });
});
