import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type {
  FinanceDataset,
  Order,
  OrderImportRequest,
  OrderStatus,
  Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { useLookups } from '../../../data/selectors';
import { getFinance, setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { goLive } from '../../transactions/__tests__/live';
import { TransactionDetailSheet } from '../../transactions/TransactionDetailSheet';
import { OrdersScreen } from '../OrdersScreen';
import { getOrdersState, resetOrdersForTests } from '../ordersStore';
import { AMAZON_FILE } from './fixtures';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
}));
jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
let mockFileText = '';
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    exists = false;
    constructor(uri: string) {
      this.uri = uri;
    }
    async text() {
      return mockFileText;
    }
    create() {}
    write() {}
    delete() {}
  },
  Directory: class {},
  Paths: { document: '/doc', cache: { uri: 'file:///cache' } },
}));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({
    canceled: false,
    assets: [{ uri: 'file:///cache/Retail.OrderHistory.1.csv', name: 'Retail.csv', size: 4000 }],
  })),
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

/** All data is invented. */
const charge = (id: string, date: string, amount: number): Transaction => ({
  ...createSampleData().transactions.find((t) => t.accountId === 'acc_card_cashback')!,
  id,
  date,
  amount,
  originalAmount: amount,
  currency: 'USD',
  name: 'Amazon',
  rawName: 'AMZN Mktp US*INVENTED',
  merchantId: null,
  splitParentId: null,
  isSplitParent: false,
  transferLinkId: null,
  receiptId: null,
  pending: false,
  excluded: false,
});

function dataset(): FinanceDataset {
  const d = createSampleData();
  return {
    ...d,
    transactions: [
      ...d.transactions,
      charge('txn_amz_lamp', '2026-10-29', -4_299),
      charge('txn_amz_stand_1', '2026-10-31', -1_599),
      charge('txn_amz_stand_2', '2026-11-02', -1_599),
    ],
  };
}

/** A stand-in Worker that keeps the orders it was sent and matches them like the real one. */
function ordersWorker() {
  let orders: Order[] = [];
  const counts = () => {
    const c: Record<OrderStatus, number> = {
      matched: 0,
      ambiguous: 0,
      unmatched: 0,
      dismissed: 0,
      applied: 0,
    };
    for (const o of orders) c[o.status] += 1;
    return c;
  };
  const one = (path: string) => orders.find((o) => path.includes(`/${o.id}/`))!;
  const put = (order: Order) => {
    orders = orders.map((o) => (o.id === order.id ? order : o));
    return order;
  };
  return {
    handlers: {
      'GET /v1/orders': () => json(200, { orders, nextCursor: null, counts: counts() }),
      'POST /v1/orders/import': (call: { body: unknown }) => {
        const body = call.body as OrderImportRequest;
        orders = body.orders.map((o, i) => {
          const status: OrderStatus =
            o.total === 4_299 ? 'matched' : o.total === 1_599 ? 'ambiguous' : 'unmatched';
          return {
            id: `ord_${i + 1}`,
            source: 'amazon',
            ...o,
            shipments: o.shipments ?? [],
            matchedTransactionId: status === 'matched' ? 'txn_amz_lamp' : null,
            status,
            createdAt: '2026-11-05T12:00:00.000Z',
            updatedAt: '2026-11-05T12:00:00.000Z',
          };
        });
        return json(200, {
          new: orders.length,
          updated: 0,
          unchanged: 0,
          matched: 1,
          ambiguous: 1,
          unmatched: 1,
        });
      },
      ...Object.fromEntries(
        [1, 2, 3].flatMap((n) => [
          [
            `POST /v1/orders/ord_${n}/match`,
            (call: { path: string; body: unknown }) => {
              const { transactionId } = call.body as { transactionId: string };
              return json(200, {
                order: put({
                  ...one(call.path),
                  status: 'matched',
                  matchedTransactionId: transactionId,
                }),
              });
            },
          ],
          [
            `POST /v1/orders/ord_${n}/dismiss`,
            (call: { path: string }) =>
              json(200, {
                order: put({ ...one(call.path), status: 'dismissed', matchedTransactionId: null }),
              }),
          ],
          [
            `POST /v1/orders/ord_${n}/apply`,
            (call: { path: string }) =>
              json(200, {
                order: put({ ...one(call.path), status: 'applied' }),
                parent: getFinance().transactions.find((t) => t.id === 'txn_amz_lamp'),
                children: [],
              }),
          ],
        ]),
      ),
    },
  };
}

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const group = (id: string) => within(screen.getByTestId(id));
const text = (id: string) => screen.getByTestId(id).props.children as string;
let backend: Awaited<ReturnType<typeof goLive>> | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  resetOrdersForTests();
  mockFileText = AMAZON_FILE;
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});

async function openWithImport() {
  const worker = ordersWorker();
  backend = await goLive(dataset(), worker.handlers);
  await render(<OrdersScreen />);
  await waitFor(() => expect(screen.getByTestId('orders-empty')).toBeTruthy());
  await press('orders-choose-file');
  await waitFor(() => expect(screen.getByTestId('orders-import-result')).toBeTruthy());
  await waitFor(() => expect(screen.getByTestId('orders-matched')).toBeTruthy());
}

describe('Amazon orders screen', () => {
  it('says orders live on the backend when none is set up', async () => {
    setBackendConfigForTests({ url: '', token: '' });
    await render(<OrdersScreen />);
    expect(screen.getByTestId('orders-no-backend')).toBeTruthy();
    await press('needs-backend-open');
    expect(goTo).toHaveBeenCalledWith('/settings/backend');
  });

  it('reads the file on the phone, sends the orders and shows them by status', async () => {
    await openWithImport();
    const sent = backend!.sent('POST /v1/orders/import');
    expect(sent).toHaveLength(1);
    const body = sent[0]!.body as OrderImportRequest;
    expect(body.source).toBe('amazon');
    expect(body.orders.map((o) => [o.externalOrderId, o.total])).toEqual([
      ['112-0000003-0000003', 1_620],
      ['112-0000002-0000002', 1_599],
      ['112-0000001-0000001', 4_299],
    ]);
    // Only order data goes: no addresses or payment fields.
    expect(JSON.stringify(body)).not.toMatch(/Address|Payment/);
    expect(text('orders-import-result')).toBe(
      'Read 3 orders: 3 new, 0 updated. Matched 1, 1 need a look, 1 not found yet. 1 row was left out (cancelled, or no date or amount).',
    );
    expect(group('orders-ambiguous').getByText('Needs a look')).toBeTruthy();
    expect(group('orders-ambiguous').getByText('1')).toBeTruthy();
    expect(group('orders-matched').getByText('1')).toBeTruthy();
    expect(group('orders-unmatched').getByText('1')).toBeTruthy();
    expect(text('order-charge-ord_3')).toBe('Charged Oct 29, $42.99');
  });

  it('lets the person pick the charge for an ambiguous order', async () => {
    await openWithImport();
    // Both charges of the right amount within a week are offered.
    expect(screen.getByTestId('order-pick-ord_2-txn_amz_stand_1')).toBeTruthy();
    expect(screen.getByTestId('order-pick-ord_2-txn_amz_stand_2')).toBeTruthy();
    await press('order-pick-ord_2-txn_amz_stand_2');
    await waitFor(() => expect(group('orders-matched').getByText('2')).toBeTruthy());
    expect(backend!.sent('POST /v1/orders/ord_2/match')[0]!.body).toEqual({
      transactionId: 'txn_amz_stand_2',
    });
    expect(screen.queryByTestId('orders-ambiguous')).toBeNull();
  });

  it('splits a matched charge by item and dismisses an order', async () => {
    await openWithImport();
    await press('order-apply-ord_3');
    await waitFor(() => expect(screen.getByTestId('orders-applied')).toBeTruthy());
    expect(backend!.sent('POST /v1/orders/ord_3/apply')).toHaveLength(1);
    expect(getOrdersState().counts?.applied).toBe(1);

    await press('order-dismiss-ord_1');
    await waitFor(() => expect(screen.queryByTestId('orders-unmatched')).toBeNull());
    expect(text('orders-dismissed')).toBe('1 dismissed order is hidden.');
  });

  it('shows a plain message for a file that is not Amazon order history', async () => {
    const worker = ordersWorker();
    backend = await goLive(dataset(), worker.handlers);
    mockFileText = 'Date,Description,Amount\n2026-10-03,Corner Cafe,-4.50\n';
    await render(<OrdersScreen />);
    await press('orders-choose-file');
    await waitFor(() =>
      expect(text('orders-import-error')).toMatch(/doesn't look like Amazon's order history/),
    );
    expect(backend.sent('POST /v1/orders/import')).toHaveLength(0);
  });

  it('shows the order items on the matched transaction', async () => {
    await openWithImport();
    function Sheet() {
      const lookups = useLookups();
      const txn = getFinance().transactions.find((t) => t.id === 'txn_amz_lamp')!;
      return <TransactionDetailSheet txn={txn} lookups={lookups} onClose={() => {}} />;
    }
    await render(<Sheet />);
    await act(() => settle());
    expect(screen.getByTestId('transaction-order-items')).toBeTruthy();
    expect(screen.getByText('Amazon order')).toBeTruthy();
    expect(screen.getByText('Invented cable pack (x2)')).toBeTruthy();
  });
});
