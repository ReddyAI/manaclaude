import { requireOptionalNativeModule } from 'expo';
import { whenStill } from '../scrolling';

jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: jest.fn(() => null),
}));

const native = requireOptionalNativeModule as jest.Mock;

/** The phone's answer to "how long has nothing moved?". */
let stillFor = 0;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
  native.mockReturnValue({ stillFor: () => stillFor });
});
afterEach(() => jest.useRealTimers());

describe('whenStill', () => {
  it('waits while something scrolls, and for a moment after it', () => {
    const work = jest.fn();
    stillFor = 5;
    whenStill(work, 600);
    jest.advanceTimersByTime(600);
    expect(work).not.toHaveBeenCalled();
    stillFor = 200;
    jest.advanceTimersByTime(295);
    expect(work).not.toHaveBeenCalled();
    stillFor = 300;
    jest.advanceTimersByTime(100);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('goes ahead when nothing moves, and where the phone part is missing', () => {
    const work = jest.fn();
    stillFor = 5000;
    whenStill(work, 600);
    native.mockReturnValue(null);
    whenStill(work, 600);
    jest.advanceTimersByTime(599);
    expect(work).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('can be called off, also while it waits for a scroll', () => {
    const work = jest.fn();
    stillFor = 0;
    const stop = whenStill(work, 100);
    jest.advanceTimersByTime(150);
    stop();
    stillFor = 5000;
    jest.advanceTimersByTime(5000);
    expect(work).not.toHaveBeenCalled();
  });
});
