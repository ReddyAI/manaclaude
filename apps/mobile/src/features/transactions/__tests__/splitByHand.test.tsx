import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type { Transaction } from '@manaclaude/shared';
import { useLookups } from '../../../data/selectors';
import { getFinance } from '../../../data/store';
import { renderScreen } from '../../planning/__tests__/helpers';
import { TransactionDetailSheet } from '../TransactionDetailSheet';
import { resetFinance } from './helpers';

import '@shopify/flash-list/jestSetup';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);
/** In the order they were typed, which is the order of their ids. */
const parts = (id: string) =>
  getFinance()
    .transactions.filter((t) => t.splitParentId === id)
    .sort((a, b) => (a.id < b.id ? -1 : 1));

function Detail({ txn }: { txn: Transaction }) {
  const lookups = useLookups();
  return <TransactionDetailSheet txn={txn} lookups={lookups} onClose={() => {}} />;
}

const purchase = () =>
  getFinance().transactions.find(
    (t) =>
      t.amount < -5000 &&
      t.currency === 'USD' &&
      t.kind === 'regular' &&
      !t.pending &&
      !t.isSplitParent &&
      !t.splitParentId &&
      !t.transferLinkId &&
      !t.receiptId &&
      t.categoryId === 'cat_groceries',
  )!;

beforeEach(() => {
  resetFinance();
});

describe('splitting by hand', () => {
  it('opens as two halves; one typed amount leaves the rest for the other', async () => {
    const txn = purchase();
    const total = Math.abs(txn.amount);
    await renderScreen(<Detail txn={txn} />);
    await press('split-transaction');
    expect(screen.getByTestId('hand-part-1-category').props.accessibilityLabel).toBe(
      'Part 1: Groceries',
    );
    await type('hand-part-1-size', '12.34');
    await press('hand-part-2-category');
    await press('category-cat_dining');
    await press('hand-split-confirm');
    const made = parts(txn.id);
    expect(made.map((p) => [p.amount, p.categoryId])).toEqual([
      [-12_34, 'cat_groceries'],
      [-(total - 12_34), 'cat_dining'],
    ]);
  });

  it('says what is wrong and keeps the button off until it is right', async () => {
    const txn = purchase();
    await renderScreen(<Detail txn={txn} />);
    await press('split-transaction');
    await type('hand-part-1-size', '1');
    await type('hand-part-2-size', '2');
    expect(screen.getByTestId('hand-split-problem').props.children).toMatch(/is left over/);
    expect(screen.getByTestId('hand-split-confirm').props.accessibilityState.disabled).toBe(true);
    await type('hand-part-2-size', '');
    expect(screen.queryByTestId('hand-split-problem')).toBeNull();
    expect(screen.getByTestId('hand-split-confirm').props.accessibilityState.disabled).toBe(false);
  });

  it('takes percentages, more parts and a note on one of them', async () => {
    const txn = purchase();
    await renderScreen(<Detail txn={txn} />);
    await press('split-transaction');
    await fireEvent.press(screen.getByText('Percent'));
    await type('hand-part-1-size', '50');
    await press('hand-split-add');
    await fireEvent.press(screen.getByLabelText('Add a note to part 2'));
    await type('hand-part-2-note', 'Birthday');
    await press('hand-split-confirm');
    const made = parts(txn.id);
    expect(made).toHaveLength(3);
    expect(made.reduce((sum, p) => sum + p.amount, 0)).toBe(txn.amount);
    expect(Math.abs(made[0]!.amount * 2 - txn.amount)).toBeLessThanOrEqual(1);
    expect(made[1]!.notes).toBe('Birthday');
  });

  it('is not offered on a linked transfer or on a part', async () => {
    const linked = getFinance().transactions.find((t) => t.transferLinkId)!;
    const view = await renderScreen(<Detail txn={linked} />);
    expect(screen.queryByTestId('split-transaction')).toBeNull();
    await view.unmount();
  });
});

describe('a split and its parts', () => {
  it('opens a part from the whole and goes back to the whole from the part', async () => {
    const txn = purchase();
    await renderScreen(<Detail txn={txn} />);
    await press('split-transaction');
    await press('hand-split-confirm');
    const [first] = parts(txn.id);
    // Listed in the order they were typed.
    expect(screen.getAllByTestId(/^split-part-/).map((row) => row.props.testID as string)).toEqual(
      parts(txn.id).map((p) => `split-part-${p.id}`),
    );
    await press(`split-part-${first!.id}`);
    expect(screen.getByTestId('open-whole')).toBeTruthy();
    // The part has its own category, which the whole has not.
    await press('change-category');
    await press('category-cat_coffee');
    expect(getFinance().transactions.find((t) => t.id === first!.id)!.categoryId).toBe(
      'cat_coffee',
    );
    await press('open-whole');
    expect(screen.getByTestId('split-children')).toBeTruthy();
    expect(screen.queryByTestId('open-whole')).toBeNull();
  });
});

describe('what the detail says', () => {
  it('names what was changed by hand', async () => {
    const txn = purchase();
    await renderScreen(<Detail txn={txn} />);
    expect(screen.queryByTestId('changed-by-you')).toBeNull();
    await press('change-category');
    await press('category-cat_coffee');
    expect(within(screen.getByTestId('changed-by-you')).getByText('Category')).toBeTruthy();
  });

  it('adds a cash entry again, dated today', async () => {
    const cash = getFinance().transactions.find(
      (t) => t.source === 'manual' && t.categoryId && t.accountId.includes('cash') && t.amount < 0,
    )!;
    const before = getFinance().transactions.length;
    await renderScreen(<Detail txn={cash} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('cash-again'));
    });
    expect(getFinance().transactions).toHaveLength(before + 1);
    const added = getFinance().transactions.find(
      (t) => t.date === '2026-11-05' && t.name === cash.name && t.id !== cash.id,
    );
    expect(added).toMatchObject({ amount: cash.amount, categoryId: cash.categoryId });
    expect(screen.getByTestId('cash-added-again')).toBeTruthy();
  });
});
