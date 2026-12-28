import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { Problem } from '@manaclaude/shared';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { setBackendStatus } from '../../../data/backend/status';
import { fakeBackend, json, settle } from '../../../data/backend/__tests__/helpers';
import { goToScreen } from '../../../navigation/navigate';
import { copyText } from '../../assistants/copy';
import { AppBoundary, AsideBoundary, PageBoundary, pageLayout } from '../Boundaries';
import { ProblemsSection } from '../ProblemsSection';
import { textForClaude, titleOf, whenOf } from '../problemText';
import { getProblems, reportProblem, resetProblems } from '../problems';

let mockSegments = ['rules'];
jest.mock('expo-router', () => ({ useSegments: () => mockSegments }));
jest.mock('../../../navigation/navigate', () => ({
  goToScreen: jest.fn(),
  goTo: jest.fn(),
  goBack: jest.fn(),
}));
jest.mock('../../assistants/copy', () => ({ copyText: jest.fn(async () => true) }));

let breaks = true;
function Page() {
  if (breaks) throw new TypeError('Rosa Diaz owes 40.12');
  return <Text>All is well</Text>;
}

let backend: ReturnType<typeof fakeBackend>;
const problem: Problem = {
  number: 12,
  kind: 'page',
  at: '2026-12-28T15:00:00.000Z',
  lastAt: '2026-12-28T16:30:00.000Z',
  times: 3,
  name: 'TypeError',
  message: "Cannot read property 'amount' of undefined",
  page: '(tabs)/transactions',
  places: ['TransactionRow (index.android.bundle:1:1234567)'],
  parts: ['Screen'],
  app: { version: '0.1.0', commit: '0123456789abcdef0123456789abcdef01234567' },
  os: 'Android 16',
  worker: null,
  steps: [
    { ago: 1.1, did: 'pressed', what: 'txn-txn*' },
    { ago: 0.3, did: 'asked', what: 'GET /v1/transactions/*', status: 200 },
    { ago: 0.1, did: 'asked', what: 'GET /v1/status', status: 0 },
  ],
};
const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
  await act(() => settle());
};

beforeEach(() => {
  jest.clearAllMocks();
  resetProblems();
  breaks = true;
  mockSegments = ['rules'];
  // React says every error it catches on the console too.
  jest.spyOn(console, 'error').mockImplementation(() => {});
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  setBackendStatus({ mode: 'live' });
  backend = fakeBackend({
    'GET /v1/problems': () => {
      const { places: _p, parts: _q, app: _a, os: _o, worker: _w, steps: _s, ...line } = problem;
      return json(200, { problems: [line] });
    },
    'GET /v1/problems/12': () => json(200, problem),
    'POST /v1/problems': () => json(201, { number: 13 }),
  });
});
afterEach(() => {
  backend.restore();
  jest.restoreAllMocks();
});

describe('a page that breaks', () => {
  it('says so with the number of the report, and tries again', async () => {
    await render(
      <>
        <PageBoundary>
          <Page />
        </PageBoundary>
        <Text>The rest</Text>
      </>,
    );
    expect(screen.getByText('Something went wrong here')).toBeTruthy();
    // What is around it stays.
    expect(screen.getByText('The rest')).toBeTruthy();
    await act(() => settle());
    expect(screen.getByTestId('broken-noted')).toHaveTextContent(/^It's problem 13 in Settings/);
    expect(JSON.stringify(backend.sent('POST /v1/problems')[0]!.body)).not.toContain('Rosa');
    await press('broken-again');
    expect(screen.getByText('Something went wrong here')).toBeTruthy();
    breaks = false;
    await press('broken-again');
    expect(screen.getByText('All is well')).toBeTruthy();
    await screen.unmount();
  });

  it('leads home, except from Home itself', async () => {
    const at = (name: string) => pageLayout({ route: { name }, children: <Page /> });
    const { rerender } = await render(at('rules'));
    await press('broken-home');
    expect(goToScreen).toHaveBeenCalledWith('/');
    await rerender(at('index'));
    expect(screen.queryByTestId('broken-home')).toBeNull();
  });
});

it('what is no page is away, until another page opens', async () => {
  const aside = () => (
    <AsideBoundary>
      <Page />
    </AsideBoundary>
  );
  const { rerender } = await render(aside());
  expect(screen.toJSON()).toBeNull();
  breaks = false;
  await rerender(aside());
  expect(screen.toJSON()).toBeNull();
  mockSegments = ['status'];
  await rerender(aside());
  expect(screen.getByText('All is well')).toBeTruthy();
});

it('when not even the lock can be drawn, nothing of yours is there', async () => {
  await render(
    <AppBoundary>
      <Text>$40.12</Text>
      <Page />
    </AppBoundary>,
  );
  expect(screen.getByTestId('app-broken')).toBeTruthy();
  expect(screen.queryByText('$40.12')).toBeNull();
  breaks = false;
  await fireEvent.press(screen.getByText('Try again'));
  expect(screen.getByText('$40.12')).toBeTruthy();
});

describe('Problems in Status', () => {
  it('lists them, and copies a whole one as text', async () => {
    await render(<ProblemsSection ready request="1" />);
    expect(await screen.findByText("Transactions couldn't be shown")).toBeTruthy();
    expect(screen.getByText(/^Problem 12, Dec 28, .*, 3 times$/)).toBeTruthy();
    await press('problem-12-copy');
    expect(copyText).toHaveBeenCalledWith(textForClaude(problem));
    expect(screen.getByText('Copied')).toBeTruthy();
  });

  it('says so when nothing went wrong', async () => {
    backend.restore();
    backend = fakeBackend({ 'GET /v1/problems': () => json(200, { problems: [] }) });
    await render(<ProblemsSection ready request="1" />);
    expect(await screen.findByTestId('problems-none')).toBeTruthy();
  });

  it('keeps them on the phone for an older backend, where they can be copied as well', async () => {
    backend.restore();
    backend = fakeBackend({});
    const id = reportProblem('code', new RangeError('x'))!;
    await render(<ProblemsSection ready request="1" />);
    expect(await screen.findByTestId('problems-older')).toHaveTextContent(
      /^Your backend needs an update first/,
    );
    await press(`problem-${id}-copy`);
    expect(copyText).toHaveBeenCalledWith(textForClaude(getProblems().waiting[0]!));
    // The backend was updated meanwhile, and "Check again" is pressed.
    backend.restore();
    backend = fakeBackend({
      'GET /v1/problems': () =>
        json(200, { problems: backend.sent('POST /v1/problems').length ? [problem] : [] }),
      'POST /v1/problems': () => json(201, { number: 1 }),
    });
    await screen.rerender(<ProblemsSection ready request="2" />);
    await act(() => settle());
    expect(getProblems()).toMatchObject({ waiting: [], older: false, numbers: { [id]: 1 } });
    expect(screen.queryByTestId('problems-older')).toBeNull();
    expect(screen.getByTestId('problem-12')).toBeTruthy();
  });

  it('shows five first, and what went wrong with the list', async () => {
    backend.restore();
    backend = fakeBackend({
      'GET /v1/problems': () =>
        json(200, {
          problems: Array.from({ length: 7 }, (_, i) => ({ ...problem, number: 20 - i })),
        }),
    });
    const { rerender } = await render(<ProblemsSection ready request="1" />);
    expect(await screen.findByTestId('problem-16')).toBeTruthy();
    expect(screen.queryByTestId('problem-15')).toBeNull();
    await press('problems-all');
    expect(screen.getByTestId('problem-14')).toBeTruthy();
    backend.restore();
    backend = fakeBackend({
      'GET /v1/problems': () => json(503, { error: 'maintenance', message: 'Try again later.' }),
    });
    await rerender(<ProblemsSection ready request="2" />);
    expect(await screen.findByText("The list couldn't be loaded. Try again later.")).toBeTruthy();
  });

  it('is not there without a backend and with nothing to say', async () => {
    await render(<ProblemsSection ready={false} request="1" />);
    expect(screen.toJSON()).toBeNull();
  });
});

describe('a report in words', () => {
  it('is a sentence for each kind', () => {
    const title = (kind: Problem['kind'], page = 'rules') => titleOf({ ...problem, kind, page });
    expect(title('page', '')).toBe("A page couldn't be shown");
    expect(title('crash')).toBe('The app closed by itself on Rules');
    expect(title('not_answering')).toBe('The app stopped answering on Rules');
    expect(title('worker', 'the bank syncs')).toBe('Your backend had an error in the bank syncs');
    expect(title('code')).toBe('Something went wrong on Rules');
    expect(title('promise', '')).toBe('Something went wrong (TypeError)');
    expect(whenOf({ at: problem.at, times: 1 }, '2026-12-28')).toMatch(/^Dec 28, \d+:00 [AP]M$/);
  });

  it('is all of it as text for Claude', () => {
    expect(textForClaude(problem)).toBe(
      `Passbook (ReddyAI/manaclaude), problem 12: a page couldn't be drawn.

TypeError: Cannot read property 'amount' of undefined
Where: (tabs)/transactions
When: 2026-12-28T15:00:00.000Z, last 2026-12-28T16:30:00.000Z, 3 times
App 0.1.0 from commit 0123456789abcdef0123456789abcdef01234567, on Android 16.

In the code, the innermost first:
  TransactionRow (index.android.bundle:1:1234567)

Parts of the page around it:
  Screen

The last steps, in seconds before it:
  1.1 pressed txn-txn*
  0.3 asked GET /v1/transactions/* (200)
  0.1 asked GET /v1/status (no answer)`,
    );
    const own = { ...problem, message: null, app: null, os: null, worker: 'abc1234', steps: [] };
    expect(textForClaude(own)).toMatch(
      /its message is left out[\s\S]*The Worker ran commit abc1234\./,
    );
  });
});
