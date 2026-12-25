import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { held, json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { getFinance, setFinance } from '../../../data/store';
import { goTo } from '../../../navigation/navigate';
import { goLive } from '../../transactions/__tests__/live';
import { OrdersScreen } from '../OrdersScreen';
import { extensionLink } from '../orderKey';
import { resetOrdersForTests } from '../ordersStore';
import { charge, order, shopWorker, withCharges } from './shopOrders';

jest.mock('expo-router', () => ({ router: {}, useLocalSearchParams: () => ({}) }));
jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const lines = (parent: string) =>
  getFinance().transactions.filter((t) => t.splitParentId === parent).length;
let backend: Awaited<ReturnType<typeof goLive>> | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  resetOrdersForTests();
  extensionLink.reset();
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});

const data = withCharges(
  charge('txn_a', '2026-10-29', -4_299),
  charge('txn_b', '2026-10-30', -5_400),
  charge('txn_c', '2026-10-31', -3_000),
  charge('txn_d', '2026-11-01', -2_100, 'Target'),
);
const orders = [
  order('ord_1', { status: 'matched', matchedTransactionId: 'txn_a' }),
  order('ord_2', { status: 'matched', matchedTransactionId: 'txn_b', total: 5_400 }),
  // One item: nothing to split.
  order('ord_3', {
    status: 'matched',
    matchedTransactionId: 'txn_c',
    total: 3_000,
    items: [{ title: 'Invented mug', quantity: 1, amount: 3_000 }],
  }),
  order('ord_4', {
    source: 'target',
    externalOrderId: '902000000001/2581',
    status: 'matched',
    matchedTransactionId: 'txn_d',
    total: 2_100,
  }),
];

async function open(extra: Parameters<typeof goLive>[1] = {}, refuse: string[] = []) {
  backend = await goLive(data, { ...shopWorker(orders, data, { refuse }), ...extra });
  await render(<OrdersScreen />);
  await waitFor(() => expect(screen.getByTestId('orders-matched')).toBeTruthy());
}

it('splits every matched charge that has several items, after asking once', async () => {
  await open();
  expect(screen.getByText('Oct 28 · Target 902000000001')).toBeTruthy();
  expect(screen.queryByTestId('order-apply-ord_3')).toBeNull();
  await press('orders-matched-action');
  expect(screen.getByText('Split 3 charges by item?')).toBeTruthy();
  await press('orders-split-all');
  await waitFor(() =>
    expect(within(screen.getByTestId('orders-applied')).getByText('3')).toBeTruthy(),
  );
  expect(['txn_a', 'txn_b', 'txn_c', 'txn_d'].map(lines)).toEqual([2, 2, 0, 2]);
  expect(backend!.sent('POST /v1/orders/ord_3/apply')).toHaveLength(0);
  expect(screen.queryByTestId('orders-splitting')).toBeNull();
  // A split order opens its charge.
  await press('order-ord_4');
  expect(goTo).toHaveBeenCalledWith('/transactions/txn_d');
});

it('leaves a charge that is refused and goes on with the others', async () => {
  await open({}, ['ord_1']);
  await press('orders-matched-action');
  await press('orders-split-all');
  await waitFor(() =>
    expect(screen.getByTestId('orders-error').props.children).toBe(
      "1 charge couldn't be split. Reload the orders and try again.",
    ),
  );
  expect(['txn_a', 'txn_b', 'txn_d'].map(lines)).toEqual([0, 2, 2]);
});

it('stops after the charge it is at when told to', async () => {
  const first = held();
  await open({ 'POST /v1/orders/ord_1/apply': () => first.promise });
  await press('orders-matched-action');
  await press('orders-split-all');
  await waitFor(() =>
    expect(screen.getByTestId('orders-splitting').props.children).toBe('Splitting 1 of 3...'),
  );
  await press('orders-split-stop');
  expect(screen.getByTestId('orders-splitting').props.children).toBe('Stopping after this one...');
  await act(async () => {
    first.release(200, {
      order: { ...orders[0]!, status: 'applied' },
      parent: { ...data.transactions.find((t) => t.id === 'txn_a')!, isSplitParent: true },
      children: [],
    });
    await settle();
  });
  await waitFor(() => expect(screen.queryByTestId('orders-splitting')).toBeNull());
  expect(backend!.sent('POST /v1/orders/ord_2/apply')).toHaveLength(0);
  expect(screen.getByTestId('orders-applied')).toBeTruthy();
});

it('stops when the backend cannot be reached', async () => {
  await open({ 'POST /v1/orders/ord_2/apply': () => json(503, { error: 'unavailable' }) });
  await press('orders-matched-action');
  await press('orders-split-all');
  await waitFor(() => expect(screen.getByTestId('orders-error')).toBeTruthy());
  expect(['txn_a', 'txn_b', 'txn_d'].map(lines)).toEqual([2, 0, 0]);
  expect(backend!.sent('POST /v1/orders/ord_4/apply')).toHaveLength(0);
});

it('says how the Chrome extension is doing, and opens its page', async () => {
  await open({
    'GET /v1/orders/key': () =>
      json(200, {
        key: { createdAt: '2026-11-01T12:00:00.000Z', lastUsedAt: '2026-11-05T10:00:00.000Z' },
      }),
  });
  await waitFor(() => expect(screen.getByText('Connected, last used 2 h ago')).toBeTruthy());
  await press('orders-extension');
  expect(goTo).toHaveBeenCalledWith('/orders/extension');
});
