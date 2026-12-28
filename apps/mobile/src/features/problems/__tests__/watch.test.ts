import { AppState } from 'react-native';
import { stepsSoFar } from '../../../data/steps';
import { getProblems, resetProblems } from '../problems';
import { appIsUp, watchForProblems } from '../watch';

/** What happens to an error that nothing else deals with, on a phone. */

type Handler = (e: unknown, fatal?: boolean) => void;
const engine = globalThis as unknown as {
  ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(h: Handler): void };
  HermesInternal?: unknown;
  __DEV__: boolean;
};
const real = { utils: engine.ErrorUtils, hermes: engine.HermesInternal };

let handler: Handler;
let unhandled: (id: number, e: unknown) => void;
const closesTheApp = jest.fn();
let appState: (state: string) => void;

beforeAll(() => {
  engine.__DEV__ = false;
  handler = closesTheApp;
  engine.ErrorUtils = {
    getGlobalHandler: () => handler,
    setGlobalHandler: (h) => void (handler = h),
  };
  engine.HermesInternal = {
    enablePromiseRejectionTracker: (o: { onUnhandled: typeof unhandled }) =>
      void (unhandled = o.onUnhandled),
  };
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appState = listener as typeof appState;
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
  watchForProblems();
});
afterAll(() => {
  engine.__DEV__ = true;
  engine.ErrorUtils = real.utils;
  engine.HermesInternal = real.hermes;
});
beforeEach(() => {
  resetProblems();
  closesTheApp.mockClear();
});

const kinds = () => getProblems().waiting.map((r) => r.kind);
const later = () => new Promise((resolve) => setTimeout(resolve, 20));

it('closes the app while it starts, once the report is saved', async () => {
  handler(new TypeError('x'), true);
  expect(closesTheApp).not.toHaveBeenCalled();
  await later();
  expect(closesTheApp).toHaveBeenCalledTimes(1);
  expect(kinds()).toEqual(['code']);
});

it('is reported and the app goes on, once it is up', async () => {
  appIsUp();
  handler(new RangeError('x'), true);
  unhandled(1, new SyntaxError('x'));
  await later();
  expect(kinds()).toEqual(['code', 'promise']);
  expect(closesTheApp).not.toHaveBeenCalled();
});

it('notes when the app is left and opened again', () => {
  appState('background');
  appState('active');
  expect(
    stepsSoFar()
      .slice(-2)
      .map((s) => s.did),
  ).toEqual(['left', 'came_back']);
  expect(stepsSoFar().some((s) => s.did === 'started')).toBe(true);
});
