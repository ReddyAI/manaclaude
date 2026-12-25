import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import type {
  BankBackfillResponse,
  BankBackfillRow,
  HistoryPolicy,
  HistoryRead,
  PolicyPreview,
} from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { router } from 'expo-router';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, held, json, settle } from '../../../data/backend/__tests__/helpers';
import { refreshDataset } from '../../../data/backend/sync';
import { setFinance } from '../../../data/store';
import { BankMonthScreen } from '../BankMonthScreen';
import { bankReviewsStore, historyStore } from '../historyApi';
import { HistorySourcesScreen } from '../HistorySourcesScreen';
import { useBankBackfill } from '../useBankBackfill';

let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    navigate: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  },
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
jest.mock('../../../data/selectors', () => ({
  ...jest.requireActual('../../../data/selectors'),
  useToday: () => '2026-11-05',
}));
jest.mock('../../../data/backend/sync', () => ({
  ...jest.requireActual('../../../data/backend/sync'),
  refreshDataset: jest.fn(async () => {}),
}));

/**
 * Fetching one saved month from the bank (Codex's PR #41), against a fake
 * Worker. In the sample data, Everyday Checking is on SimpleFIN, the travel
 * card on Sophtron and High-Yield Savings on Plaid. Invented data only.
 */

const inRoot = (ui: ReactElement) => <GestureHandlerRootView>{ui}</GestureHandlerRootView>;
const sample = createSampleData({ today: '2026-11-05' });
const TOKEN = 'a'.repeat(64);
const TOKEN2 = 'b'.repeat(64);
const MONTH = '2025-04';
/** The month of the pinned "today": saved, but not over. */
const CURRENT = '2026-11';

const policy: HistoryPolicy = {
  defaultCutoff: '2026-12-01',
  accounts: [
    { accountId: 'acc_checking', mode: 'default', replacementMonths: [MONTH, '2025-02', CURRENT] },
    { accountId: 'acc_savings', mode: 'default', replacementMonths: [MONTH] },
  ],
};

function read(): HistoryRead {
  const months = (id: string) => {
    const c = policy.accounts.find((a) => a.accountId === id);
    return c && c.mode !== 'monefy_only' ? c.replacementMonths : [];
  };
  return {
    version: 3,
    policy,
    accounts: ['acc_checking', 'acc_savings', 'acc_card_cashback', 'acc_card_travel'].map(
      (accountId) => ({
        accountId,
        effective: {
          cutoff: '2026-12-01',
          replacementMonths: months(accountId),
          origin: 'default' as const,
        },
        periods: [{ source: 'bank' as const, from: '2026-12-01', to: null }],
        coverage: { status: 'unknown' as const, complete: false as const, message: 'Unknown.' },
      }),
    ),
  };
}

const row = (
  externalId: string,
  date: string,
  amount: number,
  disposition: BankBackfillRow['disposition'] = 'new',
  name = 'Invented Grocer',
): BankBackfillRow => ({ externalId, date, amount, currency: 'USD', name, disposition });

const ROWS: BankBackfillRow[] = [
  row('sf_1', '2025-04-03', -4_250),
  row('sf_2', '2025-04-18', 250_000, 'new', 'Invented Payroll'),
  row('sf_3', '2025-04-09', -1_999, 'possible_duplicate', 'Invented Cafe'),
  row('sf_4', '2025-04-10', -700, 'existing', 'Invented Kiosk'),
];

function answer(patch: Partial<BankBackfillResponse> = {}): BankBackfillResponse {
  return {
    accountId: 'acc_checking',
    month: MONTH,
    coverage: 'unknown',
    rows: ROWS,
    previewToken: TOKEN,
    added: 0,
    ...patch,
  };
}

let backend: ReturnType<typeof fakeBackend>;

beforeEach(async () => {
  historyStore.reset();
  bankReviewsStore.reset();
  jest.mocked(refreshDataset).mockClear();
  jest.mocked(router.push).mockClear();
  mockParams = { account: 'acc_checking', month: MONTH };
  await act(() => {
    setFinance(sample);
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  });
});
afterEach(() => backend?.restore());

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};

const PREVIEW = 'POST /v1/history-policy/backfill/preview';
const COMMIT = 'POST /v1/history-policy/backfill/commit';

async function openScreen() {
  await render(inRoot(<BankMonthScreen />));
  await waitFor(() => expect(screen.getByTestId('backfill-ask')).toBeTruthy());
}

describe('History sources: saved months to fetch', () => {
  it('offers the saved months that are over on SimpleFIN and Sophtron accounts, and opens one', async () => {
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      'GET /v1/history-policy/bank-reviews': () => json(200, { reviews: [] }),
    });
    await render(inRoot(<HistorySourcesScreen />));
    await waitFor(() => expect(screen.getByTestId('history-fetch-acc_checking')).toBeTruthy());
    expect(screen.getByTestId(`history-fetch-acc_checking-${MONTH}`)).toBeTruthy();
    expect(screen.getByTestId('history-fetch-acc_checking-2025-02')).toBeTruthy();
    // A month that is not over yet has no chip, only a line.
    expect(screen.queryByTestId(`history-fetch-acc_checking-${CURRENT}`)).toBeNull();
    expect(screen.getByTestId('history-fetch-waiting-acc_checking')).toHaveTextContent(
      'November 2026 can be fetched once it is over.',
    );
    // Plaid: the months are saved, but only a statement can fill them.
    expect(screen.getByTestId('history-fetch-blocked-acc_savings')).toHaveTextContent(
      /^Plaid Trial can't fetch past months\./,
    );
    // Nothing saved for the cards: nothing to show.
    expect(screen.queryByTestId('history-fetch-acc_card_travel')).toBeNull();

    await press(`history-fetch-acc_checking-${MONTH}`);
    expect(router.push).toHaveBeenCalledWith(`/history/fetch?account=acc_checking&month=${MONTH}`);
    expect(backend.sent(PREVIEW)).toHaveLength(0);
  });

  it('says a month ticked but not saved can be fetched only after saving', async () => {
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      'GET /v1/history-policy/bank-reviews': () => json(200, { reviews: [] }),
    });
    await render(inRoot(<HistorySourcesScreen />));
    await waitFor(() => expect(screen.getByTestId('history-fetch-acc_checking')).toBeTruthy());
    expect(screen.queryByTestId('history-fetch-unsaved-acc_checking')).toBeNull();
    await press('history-older-acc_checking');
    await press('history-month-acc_checking-2025-03');
    expect(screen.getByTestId('history-fetch-unsaved-acc_checking')).toHaveTextContent(
      /after you check and save/,
    );
    expect(screen.queryByTestId('history-fetch-acc_checking-2025-03')).toBeNull();
  });

  it("offers the saved months, not the ones in a check that wasn't saved", async () => {
    const checked: HistoryPolicy = {
      ...policy,
      accounts: policy.accounts.map((a) =>
        a.accountId === 'acc_checking' && a.mode === 'default'
          ? { ...a, replacementMonths: [...a.replacementMonths, '2025-03'].sort() }
          : a,
      ),
    };
    const checkAnswer: PolicyPreview = {
      expectedVersion: 3,
      policy: checked,
      previewToken: TOKEN,
      allowed: true,
      conflicts: [],
      boundaryCandidates: [],
      pendingBankReviews: 0,
      accounts: read().accounts.map((h) =>
        h.accountId === 'acc_checking' && h.effective
          ? {
              ...h,
              effective: {
                ...h.effective,
                replacementMonths: [...h.effective.replacementMonths, '2025-03'].sort(),
              },
            }
          : h,
      ),
      warnings: [],
    };
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      'GET /v1/history-policy/bank-reviews': () => json(200, { reviews: [] }),
      'POST /v1/history-policy/preview': () => json(200, checkAnswer),
    });
    await render(inRoot(<HistorySourcesScreen />));
    await waitFor(() => expect(screen.getByTestId('history-fetch-acc_checking')).toBeTruthy());
    await press('history-older-acc_checking');
    await press('history-month-acc_checking-2025-03');
    await press('history-check-button');
    expect(screen.getByTestId('history-check-headline')).toHaveTextContent('Ready to save');
    expect(screen.queryByTestId('history-fetch-acc_checking-2025-03')).toBeNull();
    expect(screen.getByTestId(`history-fetch-acc_checking-${MONTH}`)).toBeTruthy();
    expect(screen.getByTestId('history-fetch-unsaved-acc_checking')).toBeTruthy();
  });
});

describe('the fetch, one request at a time', () => {
  it('sends one preview and one save however fast it is called', async () => {
    const slowPreview = held();
    const slowSave = held();
    backend = fakeBackend({
      [PREVIEW]: () => slowPreview.promise,
      [COMMIT]: () => slowSave.promise,
    });
    const { result } = await renderHook(() => useBankBackfill('acc_checking', MONTH));
    await act(async () => {
      void result.current.ask();
      void result.current.ask();
      await settle();
    });
    expect(backend.sent(PREVIEW)).toHaveLength(1);
    await act(async () => {
      slowPreview.release(200, answer());
      await settle();
    });
    expect(result.current.preview?.previewToken).toBe(TOKEN);
    await act(async () => {
      void result.current.add();
      void result.current.add();
      void result.current.ask();
      await settle();
    });
    expect(backend.sent(COMMIT)).toHaveLength(1);
    expect(backend.sent(PREVIEW)).toHaveLength(1);
    await act(async () => {
      slowSave.release(200, answer({ added: 2 }));
      await settle();
    });
    expect(result.current.outcome).toEqual({ kind: 'added', added: 2 });
    expect(result.current.preview).toBeNull();
  });
});

describe('Fetch a month', () => {
  it('asks only when told, shows what would be added and held, and adds with the preview token', async () => {
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => json(200, answer()),
      [COMMIT]: () => json(200, answer({ added: 2 })),
    });
    await openScreen();
    expect(backend.sent(PREVIEW)).toHaveLength(0);
    expect(screen.getByTestId('backfill-now')).toHaveTextContent(/^Saved now for April 2025: /);

    await press('backfill-ask');
    expect(backend.sent(PREVIEW)[0]!.body).toEqual({ accountId: 'acc_checking', month: MONTH });
    expect(screen.getByTestId('backfill-summary')).toHaveTextContent(
      'The bank sent 4 posted transactions for April 2025: 2 new, 2 not added.',
    );
    expect(screen.getByTestId('backfill-totals-USD')).toHaveTextContent(
      '2 in USD: $2,500.00 in, $42.50 out',
    );
    expect(screen.getByTestId('backfill-row-new-sf_1')).toHaveTextContent(/Invented Grocer/);
    expect(screen.getByTestId('backfill-row-new-sf_2')).toHaveTextContent(/Invented Payroll/);
    expect(screen.getByTestId('backfill-held-possible_duplicate')).toHaveTextContent(
      /1 looks like a transaction already in this account/,
    );
    expect(screen.getByTestId('backfill-row-possible_duplicate-sf_3')).toBeTruthy();
    // Rows already saved are folded until asked for.
    expect(screen.getByTestId('backfill-held-existing')).toHaveTextContent(
      /1 is already saved from this connection/,
    );
    expect(screen.queryByTestId('backfill-row-existing-sf_4')).toBeNull();
    await press('backfill-show-existing');
    expect(screen.getByTestId('backfill-row-existing-sf_4')).toBeTruthy();
    expect(screen.getByTestId('backfill-add')).toHaveTextContent('Add 2 transactions');
    expect(backend.sent(COMMIT)).toHaveLength(0);

    await press('backfill-add');
    expect(backend.sent(COMMIT)).toHaveLength(1);
    expect(backend.sent(COMMIT)[0]!.body).toEqual({
      accountId: 'acc_checking',
      month: MONTH,
      previewToken: TOKEN,
    });
    expect(screen.getByTestId('backfill-added')).toHaveTextContent(
      /^Added 2 transactions from the bank to Everyday Checking for April 2025\./,
    );
    expect(refreshDataset).toHaveBeenCalled();
    // The used preview is gone: nothing can send its token again.
    expect(screen.queryByTestId('backfill-add')).toBeNull();
    expect(screen.getByTestId('backfill-ask')).toHaveTextContent('Ask the bank again');
    await press('backfill-import');
    expect(router.push).toHaveBeenCalledWith('/import');
  });

  it('one tap, one save, even when tapped twice while it is on its way', async () => {
    const slow = held();
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => json(200, answer()),
      [COMMIT]: () => slow.promise,
    });
    await openScreen();
    await press('backfill-ask');
    await fireEvent.press(screen.getByTestId('backfill-add'));
    await fireEvent.press(screen.getByTestId('backfill-add'));
    await act(() => settle());
    expect(backend.sent(COMMIT)).toHaveLength(1);
    await act(async () => {
      slow.release(200, answer({ added: 2 }));
      await settle();
    });
    expect(screen.getByTestId('backfill-added')).toBeTruthy();
    expect(backend.sent(COMMIT)).toHaveLength(1);
  });

  it('a changed answer saves nothing, drops the preview and never resends its token', async () => {
    let previews = 0;
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => {
        previews += 1;
        return json(200, answer({ previewToken: previews === 1 ? TOKEN : TOKEN2 }));
      },
      [COMMIT]: () =>
        json(409, {
          error: 'backfill_changed',
          message: 'History or the provider response changed. Preview the month again.',
        }),
    });
    await openScreen();
    await press('backfill-ask');
    await press('backfill-add');
    expect(screen.getByTestId('backfill-problem')).toHaveTextContent(
      /^The bank's answer or your history changed since this preview .*nothing was added/,
    );
    expect(screen.queryByTestId('backfill-add')).toBeNull();
    expect(backend.sent(COMMIT)).toHaveLength(1);
    expect(backend.sent(PREVIEW)).toHaveLength(1);

    await press('backfill-ask');
    expect(backend.sent(PREVIEW)).toHaveLength(2);
    await press('backfill-add');
    expect(backend.sent(COMMIT)[1]!.body).toMatchObject({ previewToken: TOKEN2 });
  });

  it('a policy change in between is treated the same way', async () => {
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => json(200, answer()),
      [COMMIT]: () => json(409, { error: 'history_policy_changed', message: 'Review again.' }),
    });
    await openScreen();
    await press('backfill-ask');
    await press('backfill-add');
    expect(screen.getByTestId('backfill-problem')).toHaveTextContent(/nothing was added/);
    expect(screen.queryByTestId('backfill-add')).toBeNull();
    // The history and the data are read again, since something changed on the Worker.
    expect(refreshDataset).toHaveBeenCalled();
    expect(backend.sent('GET /v1/history-policy').length).toBeGreaterThan(1);
  });

  it('a lost answer is checked by asking again, where added rows show as saved', async () => {
    const lost = held();
    let previews = 0;
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => {
        previews += 1;
        return json(
          200,
          previews === 1
            ? answer()
            : answer({
                previewToken: TOKEN2,
                rows: ROWS.map((r) =>
                  r.disposition === 'new' ? { ...r, disposition: 'existing' } : r,
                ),
              }),
        );
      },
      [COMMIT]: () => lost.promise,
    });
    await openScreen();
    await press('backfill-ask');
    await fireEvent.press(screen.getByTestId('backfill-add'));
    await act(async () => {
      lost.fail();
      await settle();
    });
    expect(screen.getByTestId('backfill-unsure')).toHaveTextContent(
      /^Your backend didn't answer, so the app doesn't know whether the transactions were added\./,
    );
    expect(screen.queryByTestId('backfill-add')).toBeNull();
    expect(backend.sent(COMMIT)).toHaveLength(1);
    expect(refreshDataset).toHaveBeenCalled();

    await press('backfill-ask');
    expect(screen.getByTestId('backfill-summary')).toHaveTextContent(/0 new, 4 not added/);
    expect(screen.getByTestId('backfill-held-existing')).toHaveTextContent(
      /3 are already saved from this connection/,
    );
    expect(screen.getByTestId('backfill-add')).toHaveTextContent('Nothing to add');
    await fireEvent.press(screen.getByTestId('backfill-add'));
    await act(() => settle());
    expect(backend.sent(COMMIT)).toHaveLength(1);
  });

  it('a 5xx the backend means on purpose is a refusal, not a lost answer', async () => {
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => json(200, answer()),
      [COMMIT]: () =>
        json(502, {
          error: 'provider_error',
          message: 'SimpleFIN sent an unexpected response (invalid transaction).',
        }),
    });
    await openScreen();
    await press('backfill-ask');
    await press('backfill-add');
    expect(screen.queryByTestId('backfill-unsure')).toBeNull();
    expect(screen.getByTestId('backfill-problem')).toHaveTextContent(
      'SimpleFIN sent an unexpected response (invalid transaction). Nothing was saved.',
    );
  });

  it('an empty month says the app cannot tell whether it was empty, and offers nothing to add', async () => {
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => json(200, answer({ rows: [] })),
    });
    await openScreen();
    await press('backfill-ask');
    expect(screen.getByTestId('backfill-summary')).toHaveTextContent(
      /^The bank sent no posted transactions for April 2025\. .*can't tell which/,
    );
    expect(screen.getByTestId('backfill-add')).toHaveTextContent('Nothing to add');
    await fireEvent.press(screen.getByTestId('backfill-add'));
    await act(() => settle());
    expect(backend.sent(COMMIT)).toHaveLength(0);
  });

  it.each([
    [
      400,
      'unsupported_backfill',
      /can't fetch past months\. Import the bank's statement for April 2025/,
    ],
    [409, 'backfill_unavailable', /still syncing or needs repair/],
    [400, 'invalid_backfill_month', /^April 2025 isn't a saved month/],
    [503, 'maintenance', /paused for a backup or an update/],
    [429, 'rate_limited', /^Limit reached\. Nothing was saved\.$/],
  ])('a preview refused with %s %s says why', async (status, error, text) => {
    backend = fakeBackend({
      'GET /v1/history-policy': () => json(200, read()),
      [PREVIEW]: () => json(status, { error, message: 'Limit reached.' }),
    });
    await openScreen();
    await press('backfill-ask');
    expect(screen.getByTestId('backfill-problem')).toHaveTextContent(text);
    expect(screen.queryByTestId('backfill-add')).toBeNull();
  });

  it('asks nothing for a month that is not saved, not over, or on a connector that cannot fetch', async () => {
    backend = fakeBackend({ 'GET /v1/history-policy': () => json(200, read()) });
    mockParams = { account: 'acc_checking', month: '2025-03' };
    const view = await render(inRoot(<BankMonthScreen />));
    await waitFor(() => expect(screen.getByTestId('backfill-not-fetchable')).toBeTruthy());
    expect(screen.getByTestId('backfill-not-fetchable')).toHaveTextContent(
      /^March 2025 isn't saved as a month the bank replaces for Everyday Checking\./,
    );
    await press('backfill-open-history');
    expect(router.push).toHaveBeenCalledWith('/history');
    await view.unmount();

    mockParams = { account: 'acc_checking', month: CURRENT };
    const later = await render(inRoot(<BankMonthScreen />));
    await waitFor(() => expect(screen.getByTestId('backfill-not-fetchable')).toBeTruthy());
    expect(screen.getByTestId('backfill-not-fetchable')).toHaveTextContent(
      /^November 2026 isn't over yet\./,
    );
    await later.unmount();

    mockParams = { account: 'acc_savings', month: MONTH };
    const plaid = await render(inRoot(<BankMonthScreen />));
    await waitFor(() => expect(screen.getByTestId('backfill-blocked')).toBeTruthy());
    expect(screen.getByTestId('backfill-blocked')).toHaveTextContent(/^Plaid Trial can't fetch/);
    await plaid.unmount();

    mockParams = { account: 'acc_nope', month: 'April' };
    await render(inRoot(<BankMonthScreen />));
    expect(screen.getByTestId('backfill-bad-link')).toBeTruthy();
    expect(backend.sent(PREVIEW)).toHaveLength(0);
  });

  it('works for a Sophtron account too', async () => {
    policy.accounts.push({
      accountId: 'acc_card_travel',
      mode: 'default',
      replacementMonths: [MONTH],
    });
    try {
      backend = fakeBackend({
        'GET /v1/history-policy': () => json(200, read()),
        [PREVIEW]: () =>
          json(
            200,
            answer({ accountId: 'acc_card_travel', rows: [row('so_1', '2025-04-05', -1_000)] }),
          ),
      });
      mockParams = { account: 'acc_card_travel', month: MONTH };
      await openScreen();
      await press('backfill-ask');
      expect(backend.sent(PREVIEW)[0]!.body).toEqual({
        accountId: 'acc_card_travel',
        month: MONTH,
      });
      expect(screen.getByTestId('backfill-add')).toHaveTextContent('Add 1 transaction');
    } finally {
      policy.accounts.pop();
    }
  });
});
