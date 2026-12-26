import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createSampleData } from '@manaclaude/shared/sample';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { json } from '../../../data/backend/__tests__/helpers';
import { getBackendStatus } from '../../../data/backend/status';
import { resetBackendForTests } from '../../../data/backend/sync';
import { buildLookups } from '../../../data/selectors';
import { updateSettings } from '../../../data/settingsStore';
import { getFinance, setFinance } from '../../../data/store';
import { haptic } from '../../../design/haptics';
import { markAllReviewed } from '../actions';
import { ReviewQueueList } from '../ReviewQueue';
import { buildReviewQueue, reviewGroups, type ReviewItem } from '../reviewQueue';
import { clearSkips } from '../reviewSkips';
import { resetFinance } from './helpers';
import { goLive } from './live';

import '@shopify/flash-list/jestSetup';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
}));
jest.mock('../../../design/haptics', () => ({
  ...jest.requireActual('../../../design/haptics'),
  haptic: jest.fn(),
}));
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const { View } = require('react-native');
  const SwipeDirection = { LEFT: 'left', RIGHT: 'right' };
  const Swipeable = ({ children, testID }: Record<string, unknown>) => (
    <View testID={testID as string}>{children as never}</View>
  );
  return { __esModule: true, default: Swipeable, SwipeDirection };
});

function queueIds(): string[] {
  const data = getFinance();
  return buildReviewQueue(data.transactions, buildLookups(data)).map((i) => i.txn.id);
}

const reviewed = (id: string) => getFinance().transactions.find((t) => t.id === id)?.reviewed;

let backend: Awaited<ReturnType<typeof goLive>> | undefined;
beforeEach(() => {
  resetFinance();
  clearSkips();
  jest.mocked(haptic).mockClear();
});
afterEach(() => {
  backend?.restore();
  backend = undefined;
  resetBackendForTests();
  setBackendConfigForTests({ url: '', token: '' });
  setFinance(createSampleData());
});

describe('mark all reviewed button', () => {
  it('asks once more before marking anything', async () => {
    const ids = queueIds();
    await render(<ReviewQueueList />);
    await fireEvent.press(screen.getByTestId('review-mark-all'));
    expect(
      screen.getByText(`Mark ${ids.length} transactions reviewed? They leave the queue.`),
    ).toBeTruthy();
    expect(ids.every((id) => reviewed(id) === false)).toBe(true);
  });

  it('cancel leaves everything unreviewed', async () => {
    const ids = queueIds();
    await render(<ReviewQueueList />);
    await fireEvent.press(screen.getByTestId('review-mark-all'));
    await fireEvent.press(screen.getByTestId('review-mark-all-cancel'));
    expect(screen.getByTestId('review-mark-all')).toBeTruthy();
    expect(ids.every((id) => reviewed(id) === false)).toBe(true);
  });

  it('the second tap marks the whole queue reviewed', async () => {
    const ids = queueIds();
    await render(<ReviewQueueList />);
    await fireEvent.press(screen.getByTestId('review-mark-all'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('review-mark-all-confirm'));
    });
    expect(ids.every((id) => reviewed(id) === true)).toBe(true);
    expect(haptic).toHaveBeenCalledWith('confirm');
    expect(screen.getByText('All caught up')).toBeTruthy();
  });
});

describe('markAllReviewed with a backend', () => {
  it('sends one review save per transaction and keeps the saved copies', async () => {
    const data = createSampleData();
    setFinance(data);
    const ids = queueIds();
    const handlers = Object.fromEntries(
      ids.map((id) => [
        `POST /v1/transactions/${id}/review`,
        () => {
          const t = data.transactions.find((x) => x.id === id)!;
          return json(200, {
            transaction: { ...t, reviewed: true, reviewedAt: '2026-12-14T10:00:00.000Z' },
          });
        },
      ]),
    );
    backend = await goLive(data, handlers);
    const result = await markAllReviewed(ids);
    expect(result).toEqual({ saved: ids.length, failed: 0 });
    for (const id of ids) {
      const sent = backend.sent(`POST /v1/transactions/${id}/review`);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.body).toEqual({ reviewed: true });
      expect(getFinance().transactions.find((t) => t.id === id)?.reviewedAt).toBe(
        '2026-12-14T10:00:00.000Z',
      );
    }
    expect(getBackendStatus().error).toBeNull();
  });

  it('puts back only the one that failed and says so', async () => {
    const data = createSampleData();
    setFinance(data);
    const ids = queueIds();
    const [bad, ...good] = ids;
    const handlers = Object.fromEntries(
      good.map((id) => [
        `POST /v1/transactions/${id}/review`,
        () => {
          const t = data.transactions.find((x) => x.id === id)!;
          return json(200, { transaction: { ...t, reviewed: true } });
        },
      ]),
    );
    handlers[`POST /v1/transactions/${bad}/review`] = () =>
      json(500, { error: 'internal', message: 'Oops.' });
    backend = await goLive(data, handlers);
    const result = await markAllReviewed(ids);
    expect(result).toEqual({ saved: good.length, failed: 1 });
    expect(reviewed(bad!)).toBe(false);
    expect(good.every((id) => reviewed(id) === true)).toBe(true);
    expect(getBackendStatus().error).toMatch(/^Not saved \(review 1 transaction\)\./);
  });

  it('skips transactions that are already reviewed', async () => {
    const data = createSampleData();
    setFinance(data);
    const done = data.transactions.find((t) => t.reviewed)!;
    backend = await goLive(data);
    const result = await markAllReviewed([done.id]);
    expect(result).toEqual({ saved: 0, failed: 0 });
    expect(backend.sent(`POST /v1/transactions/${done.id}/review`)).toHaveLength(0);
  });
});

describe('review by merchant', () => {
  // With everything new in the list a shop comes up often.
  const everything = () => {
    const data = getFinance();
    const { moneyPolicies, cardRewards } = data.settings;
    const rules = { askAbout: 'everything' as const, aiEnabled: true };
    return buildReviewQueue(
      data.transactions,
      buildLookups(data, moneyPolicies, cardRewards, rules),
    );
  };
  beforeEach(() => updateSettings({ askAbout: 'everything' }));
  afterEach(() => updateSettings({ askAbout: 'unclear' }));

  it('lists names that come up more than once, most first', () => {
    const items = [
      { title: 'Corner Cafe' },
      { title: 'Grocer' },
      { title: 'Corner Cafe' },
      { title: 'Grocer' },
      { title: 'Corner Cafe' },
      { title: 'Bookshop' },
    ] as ReviewItem[];
    expect(reviewGroups(items)).toEqual([
      { title: 'Corner Cafe', count: 3 },
      { title: 'Grocer', count: 2 },
    ]);
  });

  it('shows one merchant and marks only its transactions reviewed', async () => {
    const group = reviewGroups(everything())[0];
    if (!group) throw new Error('the sample queue has no repeated merchant');
    const all = everything().map((i) => i.txn.id);
    const mine = everything()
      .filter((i) => i.title === group.title)
      .map((i) => i.txn.id);
    await render(<ReviewQueueList />);
    await fireEvent.press(screen.getByTestId(`review-group-${group.title}`));
    await fireEvent.press(screen.getByTestId('review-mark-all'));
    expect(
      screen.getByText(
        `Mark ${group.count} transactions from ${group.title} reviewed? They leave the queue.`,
      ),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('review-mark-all-confirm'));
    });
    expect(mine.every((id) => reviewed(id) === true)).toBe(true);
    const others = all.filter((id) => !mine.includes(id));
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((id) => reviewed(id) === false)).toBe(true);
    // The group is gone, so the whole rest of the queue shows again.
    expect(screen.getByTestId('review-mark-all')).toBeTruthy();
  });
});
