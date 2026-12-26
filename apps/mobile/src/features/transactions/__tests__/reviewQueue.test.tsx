import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { buildLookups } from '../../../data/selectors';
import { getFinance } from '../../../data/store';
import { haptic } from '../../../design/haptics';
import { updateSettings } from '../../../data/settingsStore';
import { goTo } from '../../../navigation/navigate';
import { setReviewed } from '../actions';
import { groupByDay } from '../display';
import { findTransactions, noFilter } from '../filters';
import { buildReviewQueue, confidenceLabel, reviewConfidence, reviewCount } from '../reviewQueue';
import { ReviewQueueList, ReviewQueueScreen } from '../ReviewQueue';
import { clearSkips, skipReview } from '../reviewSkips';
import { TransactionsScreen } from '../TransactionsScreen';
import { resetFinance } from './helpers';

import '@shopify/flash-list/jestSetup';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
}));
jest.mock('../../../navigation/navigate', () => ({
  ...jest.requireActual('../../../navigation/navigate'),
  goTo: jest.fn(),
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));

// The real swipeable needs Reanimated's native runtime. This stand-in renders
// the row and exposes the handlers, so a test can "swipe" by calling them.
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const { View } = require('react-native');
  const SwipeDirection = { LEFT: 'left', RIGHT: 'right' };
  const Swipeable = ({ children, testID, onSwipeableOpen }: Record<string, unknown>) => (
    <View testID={testID as string} onSwipeableOpen={onSwipeableOpen}>
      {children as never}
    </View>
  );
  return { __esModule: true, default: Swipeable, SwipeDirection };
});

function queue() {
  const data = getFinance();
  return buildReviewQueue(data.transactions, buildLookups(data));
}

describe('review queue order', () => {
  beforeEach(() => {
    resetFinance();
    clearSkips();
  });

  it('asks about the money first, then lists the least certain categories', () => {
    const items = queue();
    expect(items.length).toBeGreaterThan(3);
    const asked = items.filter((i) => i.odd).length;
    expect(asked).toBeGreaterThan(0);
    expect(items.slice(0, asked).every((i) => i.odd)).toBe(true);
    const confidences = items.slice(asked).map((i) => i.confidence);
    expect(confidences).toEqual([...confidences].sort((a, b) => a - b));
    // Each one says why it is asked.
    expect(items.every((i) => (i.why ?? '').length > 10)).toBe(true);
  });

  it('puts a transaction with no category before every AI guess', () => {
    const items = queue().filter((i) => !i.odd);
    expect(items[0]?.txn.categoryId).toBeNull();
    expect(items[0]?.confidence).toBe(0);
    expect(items[0]?.why).toBe('It has no category yet.');
    // The 34% Venmo guess comes before the 41% Amazon guess.
    const venmo = items.findIndex((i) => i.txn.rawName.startsWith('VENMO'));
    const amazon = items.findIndex((i) => i.confidence === 0.41);
    expect(venmo).toBeGreaterThan(-1);
    expect(amazon).toBeGreaterThan(venmo);
    expect(items[venmo]?.why).toBe('The AI is only 34% sure of the category.');
  });

  it('files the clear ones by itself, and brings them back for who wants to see everything', () => {
    const data = getFinance();
    const asking = (askAbout: 'unclear' | 'everything' | 'nothing') =>
      buildLookups(data, undefined, undefined, { askAbout, aiEnabled: true });
    const count = (l: ReturnType<typeof asking>) => buildReviewQueue(data.transactions, l).length;
    const filed = (l: ReturnType<typeof asking>) =>
      findTransactions(data, l, { ...noFilter(), flags: ['filed'] }, '2026-11-05').rows.length;
    const [unclear, everything, nothing] = [
      asking('unclear'),
      asking('everything'),
      asking('nothing'),
    ] as const;
    expect(count(unclear)).toBeLessThan(count(everything));
    expect(count(nothing)).toBe(0);
    expect(filed(unclear)).toBeGreaterThan(0);
    expect(filed(everything)).toBe(0);
    expect(filed(nothing)).toBe(count(everything));
    const toLook = findTransactions(
      data,
      unclear,
      { ...noFilter(), flags: ['unreviewed'] },
      '2026-11-05',
    );
    expect(new Set(toLook.rows.map((t) => t.id))).toEqual(
      new Set(buildReviewQueue(data.transactions, unclear).map((i) => i.txn.id)),
    );
    // The dot in the list means the same.
    const dots = groupByDay(data.transactions, unclear, '2026-11-05').filter(
      (i) => i.type === 'row' && i.toReview,
    );
    expect(dots).toHaveLength(count(unclear));
  });

  it('leaves out reviewed transactions, split lines and the second side of a linked transfer', () => {
    const data = getFinance();
    const lookups = buildLookups(data);
    const ids = new Set(queue().map((i) => i.txn.id));
    for (const t of data.transactions) {
      if (t.reviewed || t.splitParentId || t.isSplitParent) expect(ids.has(t.id)).toBe(false);
    }
    for (const link of data.transferLinks) {
      expect(ids.has(link.inTransactionId)).toBe(false);
    }
    expect(reviewCount(data.transactions, lookups)).toBe(ids.size);
  });

  it('treats rule and user categories as certain, and a linked transfer as its match score', () => {
    const data = getFinance();
    const lookups = buildLookups(data);
    const ruled = data.transactions.find((t) => t.categorySource === 'rule' && !t.transferLinkId);
    if (!ruled) throw new Error('sample has no rule-categorised transaction');
    expect(reviewConfidence(ruled, lookups)).toBe(1);
    const link = data.transferLinks[0];
    const out = data.transactions.find((t) => t.id === link?.outTransactionId);
    if (!out || !link) throw new Error('sample has no linked transfer');
    expect(reviewConfidence(out, lookups)).toBe(link.matchScore ?? 1);
  });

  it('moves skipped transactions to the end without reviewing them', async () => {
    const first = queue()[0];
    const second = queue()[1];
    if (!first || !second) throw new Error('queue too short');
    await act(() => skipReview(first.txn.id));
    const after = buildReviewQueue(getFinance().transactions, buildLookups(getFinance()), [
      first.txn.id,
    ]);
    expect(after[0]?.txn.id).toBe(second.txn.id);
    expect(after.at(-1)?.txn.id).toBe(first.txn.id);
    expect(after.at(-1)?.skipped).toBe(true);
    expect(getFinance().transactions.find((t) => t.id === first.txn.id)?.reviewed).toBe(false);
  });

  it('labels the confidence', () => {
    const items = queue();
    expect(confidenceLabel(items.find((i) => i.confidence === 0)!)).toBe('No category');
    const guess = items.find((i) => i.txn.aiCategoryConfidence === 0.34);
    expect(confidenceLabel(guess!)).toBe('AI 34%');
  });
});

describe('review queue swipes', () => {
  beforeEach(() => {
    resetFinance();
    clearSkips();
    (haptic as jest.Mock).mockClear();
  });

  it('swipe right marks the transaction reviewed with the confirm haptic', async () => {
    await render(<ReviewQueueList />);
    const top = queue()[0]!;
    const row = await screen.findByTestId(`swipe-${top.txn.id}`);
    await act(async () => row.props.onSwipeableOpen('right'));
    expect(getFinance().transactions.find((t) => t.id === top.txn.id)?.reviewed).toBe(true);
    expect(haptic).toHaveBeenCalledWith('confirm');
    expect(screen.queryByTestId(`swipe-${top.txn.id}`)).toBeNull();
  });

  it('the check marks it reviewed too', async () => {
    await render(<ReviewQueueList />);
    const top = queue()[0]!;
    await fireEvent.press(await screen.findByTestId(`review-check-${top.txn.id}`));
    expect(getFinance().transactions.find((t) => t.id === top.txn.id)?.reviewed).toBe(true);
    expect(haptic).toHaveBeenCalledWith('confirm');
    expect(screen.queryByTestId(`swipe-${top.txn.id}`)).toBeNull();
  });

  it('swipe left skips: still unreviewed, moved to the end, no confirm haptic', async () => {
    await render(<ReviewQueueList />);
    const top = queue()[0]!;
    const row = await screen.findByTestId(`swipe-${top.txn.id}`);
    await act(async () => row.props.onSwipeableOpen('left'));
    const moved = buildReviewQueue(getFinance().transactions, buildLookups(getFinance()), [
      top.txn.id,
    ]);
    expect(moved.at(-1)?.txn.id).toBe(top.txn.id);
    expect(getFinance().transactions.find((t) => t.id === top.txn.id)?.reviewed).toBe(false);
    expect(haptic).not.toHaveBeenCalledWith('confirm');
  });

  it('shows All caught up once everything is reviewed', async () => {
    await act(async () => {
      for (const item of queue()) setReviewed(item.txn.id, true);
    });
    await render(<ReviewQueueList />);
    expect(screen.getByText('All caught up')).toBeTruthy();
  });

  it('opens the detail sheet when a row is tapped', async () => {
    await render(<ReviewQueueList />);
    const top = queue()[0]!;
    await fireEvent.press(await screen.findByTestId(`txn-${top.txn.id}`));
    expect(screen.getByTestId('transaction-detail')).toBeTruthy();
  });
});

describe('why it is asked', () => {
  beforeEach(() => {
    resetFinance();
    clearSkips();
  });
  afterEach(async () => {
    await act(() => updateSettings({ askAbout: 'unclear' }));
  });

  it('stands under the row and on the transaction, and a check answers it', async () => {
    const item = queue().find((i) => i.why?.startsWith('Charged twice?'))!;
    await render(<ReviewQueueList />);
    expect(screen.getByTestId(`review-check-${item.txn.id}-why`)).toHaveTextContent(item.why!);
    await fireEvent.press(screen.getByTestId(`txn-${item.txn.id}`));
    expect(screen.getByTestId('review-why')).toHaveTextContent(item.why!);
    expect(screen.getByText('To review')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('toggle-reviewed'));
    expect(screen.queryByTestId('review-why')).toBeNull();
    expect(queue().some((i) => i.txn.id === item.txn.id)).toBe(false);
  });

  it('offers what money in can be when it fits no purchase', async () => {
    const item = queue().find((i) => i.why?.startsWith('Money came in'))!;
    await render(<ReviewQueueList />);
    await fireEvent.press(screen.getByTestId(`review-check-${item.txn.id}-answer-cash-back`));
    expect(getFinance().moneyBack).toMatchObject([
      { creditId: item.txn.id, purchaseId: null, kind: 'cash_back' },
    ]);
  });

  it('leads to the setting, and to what the app filed when nothing is asked', async () => {
    const { unmount } = await render(<ReviewQueueList />);
    await fireEvent.press(screen.getByTestId('review-settings'));
    expect(goTo).toHaveBeenLastCalledWith('/settings/review');
    await unmount();
    await act(() => updateSettings({ askAbout: 'nothing' }));
    await render(<ReviewQueueList />);
    expect(screen.getByText('Nothing is asked')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-filed'));
    const path = jest.mocked(goTo).mock.lastCall![0] as string;
    expect(path).toMatch(/^\/transactions\/list\?/);
    expect(new URLSearchParams(path.split('?')[1]).get('title')).toBe('Filed by the app');
  });
});

describe('the plus button for cash', () => {
  beforeEach(() => {
    resetFinance();
    clearSkips();
  });

  it('floats over the transactions, and never over the check buttons', async () => {
    await render(<TransactionsScreen />);
    expect(screen.getByTestId('cash-quick-add')).toBeTruthy();
    await fireEvent.press(screen.getByText(/^To review/));
    expect(await screen.findByTestId(`review-check-${queue()[0]!.txn.id}`)).toBeTruthy();
    expect(screen.queryByTestId('cash-quick-add')).toBeNull();
  });

  it('is not on the review page', async () => {
    await render(<ReviewQueueScreen />);
    expect(await screen.findByTestId(`review-check-${queue()[0]!.txn.id}`)).toBeTruthy();
    expect(screen.queryByTestId('cash-quick-add')).toBeNull();
  });
});
