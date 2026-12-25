import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Order, Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { resetBackendForTests } from '../../../data/backend/sync';
import { useLookups } from '../../../data/selectors';
import { getFinance, setFinance } from '../../../data/store';
import { goLive } from '../../transactions/__tests__/live';
import { TransactionDetailSheet } from '../../transactions/TransactionDetailSheet';
import { resetOrdersForTests } from '../ordersStore';
import { charge, order, shopWorker, withCharges } from './shopOrders';

jest.mock('expo-router', () => ({ router: {}, useLocalSearchParams: () => ({}) }));
jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goBack: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
beforeEach(resetOrdersForTests);
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});

function Sheet({ id }: { id: string }) {
  const lookups = useLookups();
  const txn = getFinance().transactions.find((t) => t.id === id)!;
  return <TransactionDetailSheet txn={txn} lookups={lookups} onClose={() => {}} />;
}

async function open(
  txn: Transaction,
  orders: Order[],
  extra: Parameters<typeof goLive>[1] = {},
): Promise<void> {
  const data = withCharges(txn);
  backend = await goLive(data, { ...shopWorker(orders, data), ...extra });
  await render(<Sheet id={txn.id} />);
  await act(() => settle());
}
const matched = (more: Partial<Order> = {}) =>
  order('ord_1', { status: 'matched', matchedTransactionId: 'txn_a', ...more });

it('looks up what a shop charge was for and splits it that way', async () => {
  await open(charge('txn_a', '2026-10-29', -4_299), [matched()]);
  expect(backend!.sent('GET /v1/orders').map((c) => c.search)).toEqual(['?transactionId=txn_a']);
  expect(screen.getByText('Amazon order')).toBeTruthy();
  expect(screen.getByTestId('transaction-order-about').props.children).toBe(
    'Oct 28 · 112-0000001-0000001',
  );
  // Tax and shipping are shared out, so the items add up to the charge.
  expect(screen.getByText('Invented cable pack (x2)')).toBeTruthy();
  expect(screen.getByText('−$26.87')).toBeTruthy();
  expect(screen.getByText('−$16.12')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('transaction-order-split'));
  await waitFor(() => expect(screen.getByTestId('split-children')).toBeTruthy());
  expect(screen.queryByTestId('transaction-order-split')).toBeNull();
  // The lines are listed once, under "Split into".
  expect(screen.getAllByText('Invented cable pack (x2)')).toHaveLength(1);
  expect(screen.getByText('Amazon order')).toBeTruthy();
});

it('can split by item again after the split was undone', async () => {
  let undone: (() => void) | undefined;
  await open(charge('txn_a', '2026-10-29', -4_299), [matched()], {
    'DELETE /v1/transactions/txn_a/split': () =>
      new Promise((resolve) => (undone = () => resolve(json(200, {})))),
  });
  await fireEvent.press(screen.getByTestId('transaction-order-split'));
  await waitFor(() => expect(screen.getByTestId('split-children')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('undo-split'));
  await waitFor(() => expect(screen.queryByTestId('split-children')).toBeNull());
  expect(screen.getByText('Invented cable pack (x2)')).toBeTruthy();
  // The backend still has the old split until it has answered.
  expect(screen.queryByTestId('transaction-order-split')).toBeNull();
  await act(() => {
    undone!();
    return settle();
  });
  expect(screen.getByTestId('transaction-order-split')).toBeTruthy();
});

it('names the only item without an amount or a split', async () => {
  await open(charge('txn_a', '2026-10-30', -2_100, 'Target'), [
    matched({
      source: 'target',
      externalOrderId: '902000000001/2581',
      total: 2_100,
      items: [{ title: 'Invented mug', quantity: 1, amount: 1_950 }],
    }),
  ]);
  expect(screen.getByText('Target order')).toBeTruthy();
  expect(screen.getByTestId('transaction-order-about').props.children).toBe(
    'Oct 28 · 902000000001',
  );
  expect(screen.getByText('Invented mug')).toBeTruthy();
  expect(screen.queryByTestId('transaction-order-split')).toBeNull();
});

it('says why a charge could not be split', async () => {
  await open(charge('txn_a', '2026-10-29', -4_299), [matched()], {
    'POST /v1/orders/ord_1/apply': () =>
      json(409, { error: 'already_split', message: 'This transaction is already split.' }),
  });
  await fireEvent.press(screen.getByTestId('transaction-order-split'));
  await waitFor(() =>
    expect(screen.getByTestId('transaction-order-problem').props.children).toBe(
      'This transaction is already split.',
    ),
  );
});

it('asks about nothing but charges of these shops', async () => {
  await open(charge('txn_a', '2026-10-29', -4_299, 'Corner Cafe'), [matched()]);
  expect(backend!.sent('GET /v1/orders')).toHaveLength(0);
  expect(screen.queryByTestId('transaction-order-items')).toBeNull();
});

it('shows nothing for a shop charge without an order', async () => {
  await open(charge('txn_a', '2026-10-29', -4_299), []);
  expect(backend!.sent('GET /v1/orders')).toHaveLength(1);
  expect(screen.queryByTestId('transaction-order-items')).toBeNull();
});
