import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import {
  DEFAULT_SETTINGS,
  type FinanceDataset,
  type MoneyBack,
  type Transaction,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { resetBackendForTests } from '../../../data/backend/sync';
import { json, settle } from '../../../data/backend/__tests__/helpers';
import { buildLookups, useLookups } from '../../../data/selectors';
import { getSettings, updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { AccountDetailScreen } from '../../accounts/AccountDetailScreen';
import { renderScreen } from '../../planning/__tests__/helpers';
import {
  answerCredit,
  cancelExpected,
  editMany,
  editTransaction,
  expectMoneyBack,
  linkTransfer,
  releaseCredit,
} from '../actions';
import { costOf, describeTransaction } from '../display';
import { buildReviewQueue } from '../reviewQueue';
import { ReviewQueueScreen } from '../ReviewQueue';
import { TransactionDetailSheet } from '../TransactionDetailSheet';
import { goLive } from './live';
import { txnById } from './helpers';

import '@shopify/flash-list/jestSetup';

let mockParams: { id?: string } = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ children, testID }: Record<string, unknown>) => (
      <View testID={testID as string}>{children as never}</View>
    ),
    SwipeDirection: { LEFT: 'left', RIGHT: 'right' },
  };
});

/** All data is invented. */
const CARD = 'acc_card_cashback';
const sample = createSampleData();
const model = sample.transactions.find(
  (t) => t.accountId === CARD && t.kind === 'regular' && !t.isSplitParent && !t.splitParentId,
)!;
const entry = (id: string, over: Partial<Transaction>): Transaction => ({
  ...model,
  id,
  originalAmount: over.amount ?? model.amount,
  name: 'Corner Market',
  rawName: 'CORNER MARKET 12',
  merchantId: null,
  categoryId: 'cat_groceries',
  categorySource: 'rule',
  aiCategoryConfidence: null,
  pending: false,
  excluded: false,
  reviewed: true,
  tagIds: [],
  receiptId: null,
  transferLinkId: null,
  recurringId: null,
  ...over,
});
const buy = entry('buy', { amount: -60_00, date: '2026-10-28' });
const other = entry('other', { amount: -25_00, date: '2026-10-30', name: 'Harbor Books' });
const credit = entry('credit', {
  amount: 10_00,
  date: '2026-11-03',
  name: 'Statement credit',
  rawName: 'STATEMENT CREDIT',
  categoryId: null,
  categorySource: null,
  reviewed: false,
});
const row = (over: Partial<MoneyBack>): MoneyBack => ({
  id: 'mb_1',
  purchaseId: 'buy',
  creditId: 'credit',
  kind: 'offer',
  status: 'confirmed',
  amount: 10_00,
  currency: 'USD',
  matchScore: null,
  matchedBy: 'user',
  createdAt: '2026-11-03T12:00:00.000Z',
  updatedAt: '2026-11-03T12:00:00.000Z',
  ...over,
});
const suggestions = [
  row({ id: 'mb_a', status: 'suggested', matchedBy: 'matcher', matchScore: 0.6 }),
  row({
    id: 'mb_b',
    purchaseId: 'other',
    status: 'suggested',
    matchedBy: 'matcher',
    matchScore: 0.5,
  }),
];
const books = (moneyBack: MoneyBack[] = []): FinanceDataset => ({
  ...sample,
  transactions: [credit, other, buy, ...sample.transactions].sort((a, b) =>
    b.date.localeCompare(a.date),
  ),
  moneyBack,
});

function Sheet({ id }: { id: string }) {
  const lookups = useLookups();
  return (
    <TransactionDetailSheet txn={txnById(getFinance(), id)} lookups={lookups} onClose={jest.fn()} />
  );
}
const rowOf = (id: string) => {
  const data = getFinance();
  return describeTransaction(txnById(data, id), buildLookups(data));
};

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
beforeEach(async () => {
  await act(() => {
    setFinance(books());
    updateSettings({ ...DEFAULT_SETTINGS });
  });
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
});

describe('money that came back, on this device', () => {
  it('ties it to the purchase you name, and unlinking gives the entry back as it was', () => {
    setFinance(books(suggestions));
    answerCredit('credit', { purchaseId: 'buy' });
    const linked = getFinance();
    expect(linked.moneyBack).toMatchObject([
      { purchaseId: 'buy', creditId: 'credit', status: 'confirmed', matchedBy: 'user' },
    ]);
    expect(txnById(linked, 'credit').reviewed).toBe(true);
    expect(rowOf('buy')).toMatchObject({
      part: { amount: -50_00 },
      about: '$60.00, $10.00 back',
    });
    expect(rowOf('credit')).toMatchObject({
      neutral: true,
      icon: 'undo-2',
      about: 'Back for Corner Market, Oct 28',
    });

    releaseCredit('credit');
    expect(getFinance().moneyBack!.every((m) => m.status === 'rejected')).toBe(true);
    expect(rowOf('buy').part).toBeUndefined();
    expect(rowOf('credit').neutral).toBeUndefined();
  });

  it('refuses more than the purchase cost, and a purchase in another currency', () => {
    const before = books();
    setFinance({
      ...before,
      transactions: before.transactions.map((t) =>
        t.id === 'other' ? { ...t, amount: -5_00 } : t,
      ),
    });
    answerCredit('credit', { purchaseId: 'other' });
    expect(getFinance().moneyBack).toEqual([]);
  });

  it('expects what was to come again once the match is undone', () => {
    const waiting = row({
      id: 'mb_w',
      creditId: null,
      status: 'expected',
      createdAt: '2026-10-29T12:00:00.000Z',
    });
    const still = () =>
      getFinance()
        .moneyBack!.filter((m) => m.status === 'expected')
        .map((m) => [m.purchaseId, m.amount, m.createdAt]);
    const before = [['buy', 10_00, waiting.createdAt]];
    setFinance(books([waiting]));
    answerCredit('credit', { purchaseId: 'buy' });
    expect(still()).toEqual([]);
    expect(rowOf('buy').about).toBe('$60.00, $10.00 back');
    releaseCredit('credit');
    expect(still()).toEqual(before);
    expect(rowOf('buy').about).toBe('$10.00 back expected');
    // Tied to it once more, then to another one.
    answerCredit('credit', { purchaseId: 'buy' });
    expect(still()).toEqual([]);
    answerCredit('credit', { purchaseId: 'other' });
    expect(still()).toEqual(before);
    expect(rowOf('other').part).toEqual({ amount: -15_00, categoryId: 'cat_groceries' });
  });

  it('shows what the totals count when the money is left out or a transfer', async () => {
    const cost = () => {
      const lookups = buildLookups(getFinance());
      return costOf(txnById(getFinance(), 'buy'), lookups).amount;
    };
    const linked = row({ expectedAmount: 10_00 });
    const ended = () => getFinance().moneyBack!.map((m) => [m.status, m.creditId]);
    setFinance(books([linked]));
    expect(cost()).toBe(-50_00);
    editTransaction('credit', { excluded: true });
    expect(cost()).toBe(-60_00);
    expect(rowOf('buy').part).toBeUndefined();
    editTransaction('credit', { excluded: false });
    expect(cost()).toBe(-50_00);
    editTransaction('credit', { kind: 'transfer' });
    expect(cost()).toBe(-60_00);
    expect(ended()).toEqual([['expected', null]]);

    setFinance(books([linked]));
    await editMany(
      { patches: new Map([['credit', { kind: 'card_payment' as const }]]), skipped: 0 },
      { type: 'kind', kind: 'card_payment' },
    );
    expect(ended()).toEqual([['expected', null]]);

    const data = books([linked]);
    const out = { ...buy, id: 'out', amount: -10_00, accountId: 'acc_checking' };
    setFinance({ ...data, transactions: [out, ...data.transactions] });
    linkTransfer('out', 'credit');
    expect(txnById(getFinance(), 'credit').transferLinkId).not.toBeNull();
    expect(cost()).toBe(-60_00);
    expect(ended()).toEqual([['expected', null]]);
  });

  it('says cash back or no purchase, and forgets it again', () => {
    answerCredit('credit', { as: 'cash_back' });
    expect(getFinance().moneyBack).toMatchObject([
      { purchaseId: null, kind: 'cash_back', status: 'confirmed' },
    ]);
    expect(rowOf('credit')).toMatchObject({ about: 'Cash back you took out', icon: 'hand-coins' });
    answerCredit('credit', { as: 'none' });
    expect(getFinance().moneyBack).toMatchObject([{ purchaseId: null, status: 'rejected' }]);
    expect(rowOf('credit').neutral).toBeUndefined();
    releaseCredit('credit');
    expect(getFinance().moneyBack).toEqual([]);
  });

  it('sends each answer to the backend, and takes it back when that refuses it', async () => {
    let refuse = false;
    backend = await goLive(books(suggestions), {
      'PUT /v1/transactions/credit/money-back': () =>
        refuse
          ? json(409, { error: 'conflict', message: 'That one is a card payment.' })
          : json(200, { moneyBack: [] }),
      'DELETE /v1/transactions/credit/money-back': () => json(200, { moneyBack: [] }),
      'POST /v1/transactions/buy/money-back/expected': () => json(201, {}),
      'DELETE /v1/money-back/mb_a': () => json(200, {}),
    });
    const sent = () =>
      backend!.calls
        .filter((c) => c.path.includes('money-back'))
        .map((c) => [c.method, c.path, c.body]);
    await act(async () => {
      answerCredit('credit', { purchaseId: 'buy' });
      await settle();
      releaseCredit('credit');
      await settle();
      expectMoneyBack(buy, { amount: 5_00, kind: 'offer' });
      await settle();
      cancelExpected('mb_a');
      await settle();
    });
    expect(sent()).toMatchObject([
      ['PUT', '/v1/transactions/credit/money-back', { purchaseId: 'buy' }],
      ['DELETE', '/v1/transactions/credit/money-back', undefined],
      ['POST', '/v1/transactions/buy/money-back/expected', { amount: 5_00, kind: 'offer' }],
      ['DELETE', '/v1/money-back/mb_a', undefined],
    ]);
    refuse = true;
    await act(async () => {
      setFinance(books(suggestions));
      answerCredit('credit', { purchaseId: 'other' });
      await settle();
    });
    expect(getFinance().moneyBack!.filter((m) => m.status === 'suggested')).toHaveLength(2);
  });
});

describe('on the page of a transaction', () => {
  it('shows what the purchase really cost and opens the money that came back', async () => {
    setFinance(books([row({})]));
    await render(<Sheet id="buy" />);
    expect(screen.getByTestId('real-cost')).toHaveTextContent('It cost you $50.00');
    await fireEvent.press(screen.getByTestId('money-back-credit'));
    expect(screen.getByText('Came back for')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('money-back-purchase-buy'));
    expect(screen.getByTestId('real-cost')).toBeTruthy();
  });

  it('asks which purchase it is for, and a tap answers', async () => {
    setFinance(books(suggestions));
    await render(<Sheet id="credit" />);
    expect(screen.getByText('Which purchase is this $10.00 for?')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('money-back-purchase-other'));
    expect(screen.getByText('Came back for')).toBeTruthy();
    expect(buildLookups(getFinance()).moneyBack.byCredit.get('credit')?.purchaseId).toBe('other');
    await fireEvent.press(screen.getByTestId('money-back-undo'));
    expect(buildLookups(getFinance()).moneyBack.byCredit.has('credit')).toBe(false);
  });

  it('finds a purchase by its name for money nobody asked about', async () => {
    await render(<Sheet id="credit" />);
    expect(screen.queryByTestId('money-back')).toBeNull();
    await fireEvent.press(screen.getByTestId('money-back-for'));
    const sheet = within(screen.getByTestId('money-back-sheet'));
    await fireEvent.changeText(sheet.getByTestId('money-back-search'), 'harbor');
    expect(sheet.queryByTestId('money-back-purchase-buy')).toBeNull();
    await fireEvent.press(sheet.getByTestId('money-back-purchase-other'));
    expect(buildLookups(getFinance()).moneyBack.byCredit.get('credit')?.purchaseId).toBe('other');
  });

  it('keeps money you know will come, and lets it go', async () => {
    await render(<Sheet id="buy" />);
    await fireEvent.press(screen.getByTestId('expect-money-back'));
    await fireEvent.press(screen.getByTestId('expect-save'));
    expect(screen.getByText('Enter an amount like 10 or 10.50')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('expect-amount'), '75');
    await fireEvent.press(screen.getByTestId('expect-save'));
    expect(getFinance().moneyBack).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('expect-amount'), '10');
    await fireEvent.press(screen.getByTestId('expect-save'));
    const [expected] = getFinance().moneyBack!;
    expect(expected).toMatchObject({ status: 'expected', creditId: null, amount: 10_00 });
    expect(screen.getByText('$10.00 expected')).toBeTruthy();
    expect(screen.queryByTestId('real-cost')).toBeNull();
    expect(rowOf('buy').about).toBe('$10.00 back expected');
    await fireEvent.press(screen.getByTestId(`cancel-expected-${expected!.id}`));
    expect(getFinance().moneyBack).toEqual([]);
  });

  it('has nothing to say on a transfer', async () => {
    const link = getFinance().transferLinks.find((l) => l.status === 'auto')!;
    await render(<Sheet id={link.outTransactionId} />);
    expect(screen.queryByTestId('expect-money-back')).toBeNull();
    expect(screen.queryByTestId('money-back-for')).toBeNull();
  });
});

describe('in the review queue', () => {
  it('asks first which purchase the money is for, with an answer a tap', async () => {
    setFinance(books(suggestions));
    const [first] = buildReviewQueue(getFinance().transactions, buildLookups(getFinance()));
    expect(first?.txn.id).toBe('credit');
    expect(first?.ask).toMatchObject({
      kind: 'money_back',
      text: 'Which purchase is this $10.00 for?',
    });
    await renderScreen(<ReviewQueueScreen />);
    const answers = screen
      .getAllByRole('button')
      .map((b) => b.props.accessibilityLabel as string | undefined)
      .filter((l) => l?.startsWith('Which purchase'));
    expect(answers).toEqual([
      'Which purchase is this $10.00 for? Corner Market, Oct 28, $60.00',
      'Which purchase is this $10.00 for? Harbor Books, Oct 30, $25.00',
      "Which purchase is this $10.00 for? It's cash back",
      'Which purchase is this $10.00 for? None of these',
    ]);
    await fireEvent.press(screen.getByLabelText(answers[0]!));
    await waitFor(() =>
      expect(buildLookups(getFinance()).moneyBack.byCredit.get('credit')?.purchaseId).toBe('buy'),
    );
    expect(txnById(getFinance(), 'credit').reviewed).toBe(true);
  });
});

describe('what a card pays back', () => {
  it('is typed in on the card, and then shows on its purchases', async () => {
    mockParams = { id: CARD };
    await renderScreen(<AccountDetailScreen />);
    await fireEvent.press(screen.getByTestId('cash-back-rates'));
    await fireEvent.press(screen.getByTestId('rate-add'));
    await fireEvent.press(screen.getByLabelText(/^Groceries/));
    await fireEvent.changeText(screen.getByTestId('rate-percent-cat_groceries'), 'three');
    await fireEvent.press(screen.getByTestId('cash-back-save'));
    expect(screen.getByText('Enter a rate like 3 or 1.5')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('rate-percent-cat_groceries'), '3%');
    await fireEvent.changeText(screen.getByTestId('rate-limit-cat_groceries'), '6000');
    await fireEvent.changeText(screen.getByTestId('rate-rest'), '1');
    await fireEvent.press(screen.getByTestId('cash-back-save'));
    expect(getSettings().cardRewards).toEqual({
      [CARD]: {
        rates: [{ categoryId: 'cat_groceries', percent: '3', yearlyLimit: 6_000_00 }],
        rest: '1',
        since: '2026-11-05',
      },
    });
    expect(screen.getByText('3% Groceries, 1% the rest')).toBeTruthy();
  });

  it('says about what a purchase earns, and takes it off only when switched on', async () => {
    const today = entry('today', { amount: -60_00, date: '2026-11-05' });
    await act(() => {
      setFinance({ ...books(), transactions: [today, ...books().transactions] });
      updateSettings({
        cardRewards: {
          [CARD]: { rates: [{ categoryId: 'cat_groceries', percent: '3' }], since: '2026-11-05' },
        },
      });
    });
    await render(<Sheet id="today" />);
    expect(screen.getByText('About $1.80 cash back')).toBeTruthy();
    const { moneyPolicies, cardRewards } = getSettings();
    const row = (policies = moneyPolicies) => {
      const data = getFinance();
      return describeTransaction(txnById(data, 'today'), buildLookups(data, policies, cardRewards));
    };
    expect(row().part).toBeUndefined();
    expect(row({ ...moneyPolicies, cashBack: 'reduce_category' })).toMatchObject({
      part: { amount: -58_20 },
      about: '$60.00, about $1.80 cash back',
    });
  });
});
