import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { smoothness, type FrameCount } from '../../../design/scrolling';
import { countText, ScrollingSection } from '../ScrollingSection';

jest.mock('../../../design/scrolling', () => ({ smoothness: jest.fn(() => null) }));

const TOP = 120;

/** The Android part, counting only while it is on. */
function phone(canCount = true) {
  let count: FrameCount | null = null;
  const part = {
    stillFor: () => 0,
    screenRate: () => ({ now: 119.99, top: TOP }),
    startCounting: jest.fn(async () => {
      if (canCount) count = { frames: 0, seconds: 0, late: 0, slowestMs: 0 };
      return canCount;
    }),
    counted: () => count,
    stopCounting: jest.fn(async () => {
      count = null;
    }),
  };
  jest.mocked(smoothness).mockReturnValue(part);
  return { ...part, scrolled: (next: FrameCount) => (count = next) };
}

beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] }));
afterEach(() => jest.useRealTimers());

it('is not there without the Android part', async () => {
  jest.mocked(smoothness).mockReturnValue(null);
  await render(<ScrollingSection />);
  expect(screen.queryByText('Scrolling')).toBeNull();
});

it('counts from when it is switched on, also after you were on other pages', async () => {
  const part = phone();
  await render(<ScrollingSection />);
  expect(screen.getByTestId('status-screen-rate')).toHaveTextContent(
    'This screen can draw 120 times a second. Right now it draws 120.',
  );
  expect(screen.queryByTestId('status-frames')).toBeNull();
  await fireEvent.press(screen.getByTestId('switch-count-frames'));
  expect(screen.getByTestId('status-frames')).toHaveTextContent('Nothing has scrolled yet.');
  part.scrolled({ frames: 1190, seconds: 10, late: 6, slowestMs: 21.7 });
  await act(() => jest.advanceTimersByTime(1000));
  const text =
    '1190 frames in 10 seconds of scrolling, 119 a second. 6 came late (0.5%). The slowest took 22 ms.';
  expect(screen.getByTestId('status-frames')).toHaveTextContent(text);

  await screen.unmount();
  await render(<ScrollingSection />);
  expect(screen.getByTestId('status-frames')).toHaveTextContent(text);
  await fireEvent.press(screen.getByTestId('switch-count-frames'));
  expect(part.stopCounting).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('status-frames')).toBeNull();
});

it('says so on an Android that does not measure frames', async () => {
  phone(false);
  await render(<ScrollingSection />);
  await fireEvent.press(screen.getByTestId('switch-count-frames'));
  expect(screen.getByText('This needs Android 12 or newer.')).toBeTruthy();
  expect(screen.queryByTestId('status-frames')).toBeNull();
});

it('puts a short scroll without a late frame in words', () => {
  expect(countText({ frames: 60, seconds: 0.5, late: 0, slowestMs: 7.2 })).toBe(
    '60 frames in 1 second of scrolling, 120 a second. None came late. The slowest took 7 ms.',
  );
});
