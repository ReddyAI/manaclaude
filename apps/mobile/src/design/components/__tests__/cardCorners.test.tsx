import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { Card } from '../Card';
import { PressableRow } from '../PressableRow';

/** A card on Android cuts its corners only while a row in it is pressed. */

jest.mock('react-native/Libraries/Utilities/Platform', () => {
  const actual = jest.requireActual('react-native/Libraries/Utilities/Platform');
  const os = actual.default ?? actual;
  const android = {
    ...os,
    OS: 'android',
    select: (o: Record<string, unknown>) => o.android ?? o.default,
  };
  return { __esModule: true, default: android };
});

const cut = () => StyleSheet.flatten(screen.getByTestId('card').props.style).overflow === 'hidden';
const row = () => screen.getByTestId('row');
const show = (onPress = jest.fn()) =>
  render(
    <Card padding="none" testID="card">
      <PressableRow testID="row" onPress={onPress}>
        <Text>Invented</Text>
      </PressableRow>
    </Card>,
  );

beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] }));
afterEach(() => jest.useRealTimers());

it('cuts them while a row is held, and a moment longer', async () => {
  await show();
  expect(cut()).toBe(false);
  await fireEvent(row(), 'pressIn');
  expect(cut()).toBe(false);
  await act(() => jest.advanceTimersByTime(100));
  expect(cut()).toBe(true);
  await fireEvent(row(), 'pressOut');
  expect(cut()).toBe(true);
  await act(() => jest.advanceTimersByTime(600));
  expect(cut()).toBe(false);
});

it('cuts them for a short tap too, which still does what it is for', async () => {
  const onPress = jest.fn();
  await show(onPress);
  await fireEvent(row(), 'press');
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(cut()).toBe(true);
  await act(() => jest.advanceTimersByTime(600));
  expect(cut()).toBe(false);
});

it('leaves them for a finger that goes on to scroll', async () => {
  await show();
  await fireEvent(row(), 'pressIn');
  await act(() => jest.advanceTimersByTime(40));
  await fireEvent(row(), 'pressOut');
  await act(() => jest.advanceTimersByTime(1000));
  expect(cut()).toBe(false);
});
