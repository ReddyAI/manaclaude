import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { AskClaude } from '../AskClaude';

jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const TEXT = 'Split the Costco run & tell me 50% of it?';
const ALL = `${TEXT}\n\nUse my Passbook connector for this.`;

beforeEach(() => jest.clearAllMocks());

it('opens Claude with the words, and copies them in case it opens empty', async () => {
  const onAsked = jest.fn();
  await render(<AskClaude text={`  ${TEXT} `} onAsked={onAsked} testID="claude" />);
  await fireEvent.press(screen.getByTestId('claude'));
  await waitFor(() => expect(onAsked).toHaveBeenCalledTimes(1));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(ALL, undefined);
  const url = new URL(jest.mocked(Linking.openURL).mock.calls[0]![0]);
  expect(url.origin + url.pathname).toBe('https://claude.ai/new');
  expect([...url.searchParams]).toEqual([['q', ALL]]);
  expect(screen.getByTestId('claude-note')).toHaveTextContent(/paste it if Claude opens empty/);
});

it('stays here when something is missing', async () => {
  await render(<AskClaude text="" check={() => false} testID="claude" />);
  await fireEvent.press(screen.getByTestId('claude'));
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
});

it('says so when nothing could open it, and copying failing is no reason to stop', async () => {
  const onAsked = jest.fn();
  jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error('no clipboard'));
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no browser'));
  await render(<AskClaude text={TEXT} onAsked={onAsked} testID="claude" />);
  await fireEvent.press(screen.getByTestId('claude'));
  await waitFor(() =>
    expect(screen.getByTestId('claude-note')).toHaveTextContent(/could not be opened/),
  );
  expect(onAsked).not.toHaveBeenCalled();
});
