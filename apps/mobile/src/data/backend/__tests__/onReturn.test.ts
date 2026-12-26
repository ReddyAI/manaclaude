import { AppState, type AppStateStatus } from 'react-native';
import { reloadOnReturn } from '../onReturn';
import { setBackendStatus } from '../status';
import { canSaveToBackend, scheduleRefresh } from '../sync';

jest.mock('../sync', () => ({
  canSaveToBackend: jest.fn(() => true),
  scheduleRefresh: jest.fn(),
}));

const START = Date.parse('2026-11-05T12:00:00.000Z');
let time = START;
let change: (state: AppStateStatus) => void;
const remove = jest.fn();

/** Another app in front for so many seconds, and back. */
function away(seconds: number, states: AppStateStatus[] = ['background']) {
  for (const s of states) change(s);
  time += seconds * 1000;
  change('active');
}

beforeEach(() => {
  jest.clearAllMocks();
  time = START;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    change = listener as typeof change;
    return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  setBackendStatus({ lastLoadedAt: '2026-11-05T11:00:00.000Z' });
});
afterEach(() => jest.restoreAllMocks());

it('loads again on coming back, and says nothing when that fails', () => {
  reloadOnReturn(() => time);
  away(10);
  expect(scheduleRefresh).toHaveBeenCalledTimes(1);
  expect(scheduleRefresh).toHaveBeenCalledWith(0, { quiet: true });
});

it('leaves a short look elsewhere alone', () => {
  reloadOnReturn(() => time);
  away(9);
  change('active');
  expect(scheduleRefresh).not.toHaveBeenCalled();
});

it('counts from when you left, through every state on the way out', () => {
  reloadOnReturn(() => time);
  change('inactive');
  time += 6_000;
  away(6, ['background']);
  expect(scheduleRefresh).toHaveBeenCalledTimes(1);
});

it('waits until the last load is a minute old', () => {
  setBackendStatus({ lastLoadedAt: new Date(START - 20_000).toISOString() });
  reloadOnReturn(() => time);
  away(15);
  expect(scheduleRefresh).toHaveBeenCalledWith(25_000, { quiet: true });
});

it("does nothing while the backend's data isn't on screen, or once it is stopped", () => {
  jest.mocked(canSaveToBackend).mockReturnValueOnce(false);
  const stop = reloadOnReturn(() => time);
  away(60);
  expect(scheduleRefresh).not.toHaveBeenCalled();
  stop();
  expect(remove).toHaveBeenCalledTimes(1);
});
