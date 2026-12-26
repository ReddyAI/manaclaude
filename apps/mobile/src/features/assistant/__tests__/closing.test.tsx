import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { goToScreen } from '../../../navigation/navigate';
import { startAssistant, stopAssistant } from '../assistant';
import { getAssistant, LEAVING_MS } from '../state';
import { Root } from './helpers';

/** The message a request ends with goes by itself, unless you touch it. */

jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
  setBackendConfigForTests({ url: '', token: '' });
  await render(<Root>{null}</Root>);
  // Without a backend this ends at once, in more words than five seconds are for.
  await act(() => startAssistant('Set the budget to $300'));
  expect(getAssistant()).toMatchObject({ phase: 'stuck', leaving: false });
});
afterEach(async () => {
  await act(() => stopAssistant());
  jest.useRealTimers();
});

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const words = () => getAssistant()!.line.split(/\s+/).length;

it('stays long enough to be read, fades and is gone', async () => {
  expect(words()).toBeGreaterThan(17);
  await wait(words() * 300 - 100);
  expect(getAssistant()).toMatchObject({ leaving: false });
  await wait(100);
  expect(getAssistant()).toMatchObject({ leaving: true });
  await wait(LEAVING_MS);
  expect(getAssistant()).toBeNull();
  expect(screen.queryByTestId('assistant-layer')).toBeNull();
});

it('stays when it is touched, also while it fades', async () => {
  const touch = () =>
    act(() => screen.getByTestId('assistant-stuck').props.onStartShouldSetResponderCapture());
  await wait(words() * 300 + 100);
  expect(getAssistant()).toMatchObject({ leaving: true });
  await touch();
  await wait(60_000);
  expect(getAssistant()).toMatchObject({ phase: 'stuck', leaving: false });
  await fireEvent.press(screen.getByTestId('assistant-close'));
  expect(getAssistant()).toMatchObject({ leaving: true });
  await wait(LEAVING_MS);
  expect(getAssistant()).toBeNull();
});

it('leaves the next request alone', async () => {
  await wait(words() * 300 - 100);
  jest.mocked(goToScreen).mockImplementation(() => {});
  await act(async () => void startAssistant('Open budgets'));
  await wait(200);
  expect(getAssistant()).toMatchObject({ goal: 'Open budgets', leaving: false });
});
