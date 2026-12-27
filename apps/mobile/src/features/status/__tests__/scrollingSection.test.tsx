import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { requireOptionalNativeModule } from 'expo';
import { countText, ScrollingSection } from '../ScrollingSection';

jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: jest.fn(() => null),
}));

const TOP = 100;

type Taken = [at: number, took: number, allowed: number, page: string][];

/** The Android part, writing frames down only while it is on. */
function phone(canCount = true) {
  let frames: Taken | null = null;
  const part = {
    stillFor: () => 0,
    screenRate: () => ({ now: 99.99, top: TOP }),
    compiledAhead: jest.fn(async (): Promise<boolean | null> => null),
    startCounting: jest.fn(async () => {
      if (canCount) frames = [];
      return canCount;
    }),
    takeFrames: () => {
      const taken = frames;
      if (frames) frames = [];
      return taken;
    },
    stopCounting: jest.fn(async () => {
      frames = null;
    }),
  };
  jest.mocked(requireOptionalNativeModule).mockReturnValue(part);
  return {
    ...part,
    scrolled: (page: string, ...due: number[]) =>
      frames?.push(...due.map((at) => [at, 5, 10, page] as Taken[number])),
  };
}

beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] }));
afterEach(() => jest.useRealTimers());

it('is not there without the Android part', async () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(null);
  await render(<ScrollingSection />);
  expect(screen.queryByText('Scrolling')).toBeNull();
});

it('counts from when it is switched on, also after you were on other pages', async () => {
  const part = phone();
  await render(<ScrollingSection />);
  expect(screen.getByTestId('status-screen-rate')).toHaveTextContent(
    'This screen can draw 100 times a second. Right now it draws 100.',
  );
  expect(screen.queryByTestId('status-frames')).toBeNull();
  await fireEvent.press(screen.getByTestId('switch-count-frames'));
  expect(screen.getByTestId('status-frames')).toHaveTextContent('Nothing has scrolled yet.');
  part.scrolled('Home', 0, 10, 20, 30, 40);
  await act(() => jest.advanceTimersByTime(1000));
  expect(screen.getByTestId('status-frames')).toHaveTextContent(
    'The screen refreshed 4 times while something moved, each time with a new picture.',
  );
  // What came before still counts.
  part.scrolled('Settings', 500, 510, 540, 550);
  await act(() => jest.advanceTimersByTime(1000));
  const text =
    'The screen refreshed 9 times while something moved. 2 of them brought no new picture (22.2%). Most were on Settings: 40.0% there. The longest gap was 30 ms, on Settings.';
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

it('says whether Android has compiled this version ahead', async () => {
  const part = phone();
  const first = await render(<ScrollingSection />);
  // Not known, so nothing is claimed.
  expect(screen.queryByTestId('status-compiled')).toBeNull();
  await first.unmount();
  part.compiledAhead.mockResolvedValue(false);
  const second = await render(<ScrollingSection />);
  expect(screen.getByTestId('status-compiled')).toHaveTextContent(/hasn't .* yet.*overnight/);
  await second.unmount();
  part.compiledAhead.mockResolvedValue(true);
  await render(<ScrollingSection />);
  expect(screen.getByTestId('status-compiled')).toHaveTextContent(
    'Android has prepared this version to run fast.',
  );
});

it('puts one page in words, and one that has no name', () => {
  const count = { all: 1200, skipped: 12, longestMs: 24.9, pages: [] };
  expect(countText(count)).toBe(
    'The screen refreshed 1,200 times while something moved. 12 of them brought no new picture (1.0%). The longest gap was 25 ms.',
  );
  const pages = [{ page: 'Home', all: 1200, skipped: 12 }];
  expect(countText({ ...count, longestOn: 'Home', pages })).toMatch(
    /\(1\.0%\)\. The longest gap was 25 ms, on Home\.$/,
  );
});
