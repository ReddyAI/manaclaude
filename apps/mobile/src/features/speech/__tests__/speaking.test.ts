import { prepare, start } from '../recognizer';
import { FIRST_WORD, LAST_WORDS, PAUSE, speak, stopSpeaking } from '../speaking';
import type { Events, Problem } from '../types';

jest.mock('../recognizer', () => ({ prepare: jest.fn(), start: jest.fn() }));

/** What the recognizer was given to call, and what it was told to do. */
let on: Events;
const running = { stop: jest.fn(), abort: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
  jest.mocked(prepare).mockResolvedValue({ lang: 'en-US' });
  jest.mocked(start).mockImplementation((_target, _names, events) => {
    on = events;
    return running;
  });
});
afterEach(() => {
  stopSpeaking();
  jest.useRealTimers();
});

async function begin() {
  const said: string[] = [];
  const end = jest.fn<void, [Problem | null]>();
  const speaking = speak(['Zerodha'], {
    start: jest.fn(),
    words: (all) => said.push(all),
    volume: jest.fn(),
    end,
  });
  await jest.advanceTimersByTimeAsync(0);
  return { speaking, said, end };
}

it('ends after a pause, with the last words', async () => {
  const { said, end } = await begin();
  expect(start).toHaveBeenCalledWith({ lang: 'en-US' }, ['Zerodha'], expect.anything());
  on.start();
  on.words('add twelve');
  await jest.advanceTimersByTimeAsync(PAUSE - 100);
  on.words('add twelve dollars');
  // The same again is no new word.
  await jest.advanceTimersByTimeAsync(PAUSE - 100);
  on.words('add twelve dollars');
  expect(running.stop).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(100);
  expect(running.stop).toHaveBeenCalledTimes(1);
  on.words('Add $12.');
  on.end(null);
  expect(said).toEqual(['add twelve', 'add twelve dollars', 'Add $12.']);
  expect(end.mock.calls).toEqual([[null]]);
  await jest.advanceTimersByTimeAsync(FIRST_WORD);
  expect(end).toHaveBeenCalledTimes(1);
});

it('waits longer for the first word, and then says nothing was heard', async () => {
  const { end } = await begin();
  on.start();
  await jest.advanceTimersByTimeAsync(FIRST_WORD - 1);
  expect(running.stop).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(running.stop).toHaveBeenCalledTimes(1);
  // The recognizer never comes back with anything.
  await jest.advanceTimersByTimeAsync(LAST_WORDS);
  expect(running.abort).toHaveBeenCalledTimes(1);
  expect(end.mock.calls).toEqual([[{ kind: 'silence' }]]);
});

it('keeps the words it has when the last ones do not come', async () => {
  const { speaking, end } = await begin();
  on.start();
  on.words('add twelve dollars');
  speaking.finish();
  speaking.finish();
  expect(running.stop).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(LAST_WORDS);
  expect(end.mock.calls).toEqual([[null]]);
});

it('stops at once when the text is sent, and writes nothing more', async () => {
  const { said, end } = await begin();
  on.start();
  on.words('add twelve dollars');
  stopSpeaking();
  expect(running.abort).toHaveBeenCalledTimes(1);
  on.words('add twelve dollars for');
  expect(said).toEqual(['add twelve dollars']);
  expect(end.mock.calls).toEqual([[null]]);
  stopSpeaking();
  expect(running.abort).toHaveBeenCalledTimes(1);
});

it('does not start any more once it was stopped', async () => {
  let ready!: (target: { lang: string }) => void;
  jest.mocked(prepare).mockReturnValue(new Promise((resolve) => (ready = resolve)));
  const { speaking, end } = await begin();
  speaking.finish();
  ready({ lang: 'en-US' });
  await jest.advanceTimersByTimeAsync(0);
  expect(start).not.toHaveBeenCalled();
  expect(end.mock.calls).toEqual([[null]]);
});

it('listens in one place at a time', async () => {
  const first = await begin();
  on.start();
  const second = await begin();
  expect(first.end.mock.calls).toEqual([[null]]);
  expect(running.abort).toHaveBeenCalledTimes(1);
  on.start();
  on.words('here');
  expect(second.said).toEqual(['here']);
  expect(first.said).toEqual([]);
});

it('passes on what stands in the way', async () => {
  jest.mocked(prepare).mockResolvedValue({ kind: 'refused', forGood: true });
  expect((await begin()).end.mock.calls).toEqual([[{ kind: 'refused', forGood: true }]]);
  jest.mocked(prepare).mockRejectedValue(new Error('gone'));
  expect((await begin()).end.mock.calls).toEqual([[{ kind: 'failed', code: 'gone' }]]);
});

it('starts the clock with the first word where the phone does not say that it listens', async () => {
  await begin();
  on.words('add');
  await jest.advanceTimersByTimeAsync(PAUSE);
  expect(running.stop).toHaveBeenCalledTimes(1);
});
