import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { updateSettings } from '../../../data/settingsStore';
import { goToScreen } from '../../../navigation/navigate';
import { setPendingQuestion, usePendingQuestion } from '../../ask/pending';
import { startAssistant } from '../assistant';
import { AssistantButton } from '../AssistantSheet';
import { setComposer } from '../composer';
import { Root } from './helpers';
import { Text } from '../../../design/components/Text';

jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('../assistant', () => ({
  startAssistant: jest.fn(async () => {}),
  stopAssistant: jest.fn(),
  pauseAssistant: jest.fn(),
  resumeAssistant: jest.fn(),
  answerAssistant: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

/** The question the Ask page would send. */
function Waiting() {
  return <Text testID="waiting">{usePendingQuestion() ?? 'none'}</Text>;
}

async function open(live: boolean) {
  await act(() =>
    setBackendConfigForTests(
      live ? { url: 'https://api.demo.test', token: 'demo-token' } : { url: '', token: '' },
    ),
  );
  await render(
    <Root>
      <AssistantButton />
      <Waiting />
    </Root>,
  );
  await fireEvent.press(screen.getByTestId('ask-entry'));
}
const write = (text: string) => fireEvent.changeText(screen.getByTestId('assistant-text'), text);
const enter = () => fireEvent(screen.getByTestId('assistant-text'), 'submitEditing');

beforeEach(() => jest.clearAllMocks());
afterEach(async () => {
  await act(() => {
    setComposer(false);
    setPendingQuestion(null);
  });
  await act(() => setBackendConfigForTests({ url: '', token: '' }));
});

it('has what you wrote done', async () => {
  await open(true);
  expect(screen.getByTestId('assistant-tell')).toBeDisabled();
  await write('  Set my restaurants budget to $300 ');
  await fireEvent.press(screen.getByTestId('assistant-tell'));
  expect(startAssistant).toHaveBeenCalledWith('Set my restaurants budget to $300');
  expect(goToScreen).not.toHaveBeenCalled();
});

it('sends a question to Ask AI', async () => {
  await open(true);
  await write('How much did I spend on coffee?');
  await fireEvent.press(screen.getByTestId('assistant-ask'));
  expect(goToScreen).toHaveBeenCalledWith('/ask');
  expect(screen.getByTestId('waiting')).toHaveTextContent('How much did I spend on coffee?');
  expect(startAssistant).not.toHaveBeenCalled();
});

it('tells a question from a command when Enter is pressed', async () => {
  await open(true);
  await write('What did I spend at Costco');
  await enter();
  expect(goToScreen).toHaveBeenCalledWith('/ask');
  await fireEvent.press(screen.getByTestId('ask-entry'));
  await write('Add $12 for lunch');
  await enter();
  expect(startAssistant).toHaveBeenCalledWith('Add $12 for lunch');
});

it('puts an example in the field, and says what works without a backend', async () => {
  await open(false);
  expect(screen.queryByTestId('assistant-ask')).toBeNull();
  expect(screen.getByText(/Without a backend it can add cash and open pages/)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('assistant-example-0'));
  expect(screen.getByTestId('assistant-text').props.value).toBe('Add $12 for lunch today');
  expect(startAssistant).not.toHaveBeenCalled();
});

it('hands it to Claude instead, and closes', async () => {
  await open(true);
  expect(screen.queryByTestId('assistant-claude')).toBeNull();
  await write('Split the last Costco run with my roommates');
  await fireEvent.press(screen.getByTestId('assistant-claude'));
  await waitFor(() => expect(Linking.openURL).toHaveBeenCalledTimes(1));
  expect(jest.mocked(Linking.openURL).mock.calls[0]![0]).toContain('Split%20the%20last%20Costco');
  expect(startAssistant).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('ask-entry'));
  expect(screen.getByTestId('assistant-text').props.value).toBe('');
});

it('offers Claude only with a backend it can look in, and while the AI is on', async () => {
  await open(false);
  await write('What did I spend at Costco');
  expect(screen.queryByTestId('assistant-claude')).toBeNull();
  await act(() => {
    setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
    updateSettings({ aiEnabled: false });
  });
  expect(screen.queryByTestId('assistant-claude')).toBeNull();
  await act(() => updateSettings({ aiEnabled: true }));
  expect(screen.getByTestId('assistant-claude')).toBeTruthy();
});
