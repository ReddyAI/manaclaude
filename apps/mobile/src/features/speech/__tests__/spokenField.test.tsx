import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { AppState, Linking } from 'react-native';
import { canSpeak, getPack } from '../recognizer';
import { SpokenField } from '../SpokenField';
import { speak } from '../speaking';
import type { Events, Problem } from '../types';

jest.mock('../recognizer', () => ({ canSpeak: jest.fn(), getPack: jest.fn() }));
jest.mock('../speaking', () => ({ speak: jest.fn() }));

/** What listening was started with. A test plays the part of the voice. */
let on: Events;
const speaking = { finish: jest.fn(), cancel: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(canSpeak).mockReturnValue(true);
  jest.mocked(speak).mockImplementation((_names, events) => {
    on = events;
    return speaking;
  });
});

function Form({ locked = false, start = '' }: { locked?: boolean; start?: string }) {
  const [text, setText] = useState(start);
  return (
    <SpokenField
      accessibilityLabel="Your answer"
      placeholder="Type here"
      value={text}
      onChangeText={setText}
      maxLength={40}
      editable={!locked}
      testID="field"
    />
  );
}
const field = () => screen.getByTestId('field').props;
const mic = () => screen.getByTestId('field-mic');
const tap = () => fireEvent.press(mic());
const note = () => screen.queryByTestId('field-note');
const ends = (problem: Problem | null) => act(() => on.end(problem));

it('writes down what is said as it is said, and leaves it there to change', async () => {
  await render(<Form />);
  expect(mic().props.accessibilityLabel).toBe('Speak instead of typing');
  await tap();
  expect(mic().props.accessibilityLabel).toBe('Stop listening');
  expect(field().placeholder).toBe('Type here');
  await act(() => on.start());
  expect(field().placeholder).toBe('Listening...');
  await act(() => on.words('add twelve'));
  await act(() => on.words('Add $12 for lunch'));
  expect(field().value).toBe('Add $12 for lunch');
  await tap();
  expect(speaking.finish).toHaveBeenCalledTimes(1);
  // It shows at once, and the last words come in after.
  expect(mic().props.accessibilityLabel).toBe('Speak instead of typing');
  await act(() => on.words('Add $12 for lunch.'));
  await ends(null);
  expect(field()).toMatchObject({ value: 'Add $12 for lunch.', placeholder: 'Type here' });
  expect(note()).toBeNull();
});

it('listens again right after a stop', async () => {
  await render(<Form />);
  await tap();
  await act(() => on.start());
  await tap();
  jest.mocked(speak).mockImplementationOnce((_names, events) => {
    // As the real one does with what still listened.
    on.end(null);
    on = events;
    return speaking;
  });
  await tap();
  expect(mic().props.accessibilityLabel).toBe('Stop listening');
  await act(() => on.start());
  expect(field().placeholder).toBe('Listening...');
});

it('goes on after what was typed, as far as there is room', async () => {
  await render(<Form start="Add $12 " />);
  await tap();
  await act(() => on.words('for lunch'));
  expect(field().value).toBe('Add $12 for lunch');
  expect(speaking.finish).not.toHaveBeenCalled();
  await act(() => on.words('for lunch with everyone from the office'));
  expect(field().value).toBe('Add $12 for lunch with everyone from the');
  expect(speaking.finish).toHaveBeenCalledTimes(1);
});

it('stops listening when you type, when it is sent, when you leave the app and when it closes', async () => {
  const listeners: ((state: string) => void)[] = [];
  const watch = jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    listeners.push(listener as never);
    return { remove: jest.fn() } as never;
  });
  await render(<Form />);
  await tap();
  // The phone asks about the microphone in a window of its own.
  expect(listeners).toHaveLength(0);
  await act(() => on.start());
  await fireEvent.changeText(screen.getByTestId('field'), 'by hand');
  expect(speaking.cancel).toHaveBeenCalledTimes(1);
  expect(field().value).toBe('by hand');
  await act(() => listeners[0]!('inactive'));
  expect(speaking.cancel).toHaveBeenCalledTimes(1);
  await act(() => listeners[0]!('background'));
  expect(speaking.cancel).toHaveBeenCalledTimes(2);
  await screen.rerender(<Form locked />);
  expect(speaking.cancel.mock.calls.length).toBeGreaterThan(2);
  expect(mic()).toBeDisabled();
  const before = speaking.cancel.mock.calls.length;
  await screen.unmount();
  expect(speaking.cancel.mock.calls.length).toBeGreaterThan(before);
  watch.mockRestore();
});

it('says what is in the way, until you try again or type', async () => {
  await render(<Form />);
  await tap();
  await ends({ kind: 'silence' });
  expect(note()).toHaveTextContent(/Nothing was heard/);
  await tap();
  expect(note()).toBeNull();
  await ends({ kind: 'failed', code: 'client 5' });
  expect(note()).toHaveTextContent(/stopped listening \(client 5\)/);
  await fireEvent.changeText(screen.getByTestId('field'), 'by hand');
  expect(note()).toBeNull();
  await tap();
  await ends({ kind: 'busy' });
  expect(note()).toHaveTextContent(/in use/);
  await tap();
  await ends({ kind: 'unsupported' });
  expect(note()).toHaveTextContent(/no offline speech recognition that Passbook can use, so/);
  await tap();
  await ends({ kind: 'unsupported', why: 'tts 0 of 45' });
  expect(note()).toHaveTextContent(/that Passbook can use \(tts 0 of 45\), so/);
});

it("opens the phone's settings when only they can allow the microphone", async () => {
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  await render(<Form />);
  await tap();
  await ends({ kind: 'refused', forGood: false });
  expect(note()).toHaveTextContent(/allow Passbook/);
  expect(screen.queryByTestId('field-settings')).toBeNull();
  await tap();
  await ends({ kind: 'refused', forGood: true });
  await fireEvent.press(screen.getByTestId('field-settings'));
  expect(open).toHaveBeenCalledTimes(1);
});

it('downloads the offline pack when you ask for it', async () => {
  let got!: (how: 'ready' | 'later') => void;
  jest.mocked(getPack).mockReturnValueOnce(new Promise((resolve) => (got = resolve)));
  await render(<Form />);
  await tap();
  await ends({ kind: 'pack', lang: 'en-IN' });
  expect(note()).toHaveTextContent(/offline pack for English \(India\)/);
  expect(getPack).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('field-get-pack'));
  expect(getPack).toHaveBeenCalledWith('en-IN');
  expect(note()).toHaveTextContent(/Downloading/);
  await act(async () => got('ready'));
  expect(note()).toHaveTextContent(/The offline pack is here/);

  await tap();
  await ends({ kind: 'pack', lang: 'en-IN' });
  jest.mocked(getPack).mockResolvedValueOnce('later');
  await fireEvent.press(screen.getByTestId('field-get-pack'));
  expect(note()).toHaveTextContent(/in its own time/);

  await tap();
  await ends({ kind: 'pack', lang: 'en-IN' });
  jest
    .mocked(getPack)
    .mockRejectedValueOnce(Object.assign(new Error('Failed'), { code: 'error_1' }));
  await fireEvent.press(screen.getByTestId('field-get-pack'));
  expect(note()).toHaveTextContent(/could not be downloaded \(error_1\)/);
});

it('is a plain field where nothing can listen', async () => {
  jest.mocked(canSpeak).mockReturnValue(false);
  await render(<Form />);
  expect(screen.queryByTestId('field-mic')).toBeNull();
  await fireEvent.changeText(screen.getByTestId('field'), 'by hand');
  expect(field()).toMatchObject({ value: 'by hand', maxLength: 40, placeholder: 'Type here' });
});
