import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import type { AiStatusResponse } from '@manaclaude/shared';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { fakeBackend, held, json, settle } from '../../../data/backend/__tests__/helpers';
import { goTo } from '../../../navigation/navigate';
import { aiStatusStore } from '../aiStatus';
import { AskScreen } from '../AskScreen';
import { setPendingQuestion } from '../pending';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn() },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

jest.mock('../../../navigation/navigate', () => ({ goTo: jest.fn(), goToScreen: jest.fn() }));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const STATUS: AiStatusResponse = {
  enabled: true,
  provider: 'workers_ai',
  configured: {
    workers_ai: true,
    anthropic: false,
    openai: false,
    chatgpt_plan: false,
    openai_compatible: false,
    gemini_paid: false,
  },
  workersAiCallsToday: 12,
  workersAiDailyLimit: 300,
};
const QUESTION = 'How much did I spend on coffee in October?';
const ANSWER = 'You spent 84.20 USD on Coffee in October 2026.';
const STATUS_KEY = 'GET /v1/ai/status';
const ASK = 'POST /v1/ai/ask';

let backend: ReturnType<typeof fakeBackend>;
let calls = 12;
function worker(ask: Parameters<typeof fakeBackend>[0][string], status = STATUS) {
  calls = status.workersAiCallsToday;
  backend = fakeBackend({
    [STATUS_KEY]: () => json(200, { ...status, workersAiCallsToday: calls }),
    [ASK]: (call) => {
      calls += 1;
      return ask(call);
    },
  });
}
const answering = () => worker(() => json(200, { answer: ANSWER }));

async function type(text: string) {
  await fireEvent.changeText(screen.getByTestId('ask-question'), text);
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

beforeEach(() => {
  jest.clearAllMocks();
  aiStatusStore.reset();
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
});
afterEach(() => backend?.restore());

describe('Ask AI', () => {
  it('asks for the backend first and sends nothing without one', async () => {
    answering();
    setBackendConfigForTests({ url: '', token: '' });
    await render(<AskScreen />);
    expect(screen.getByText('Set up the backend first')).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });

  it('shows what the AI is set to and today’s use', async () => {
    answering();
    await render(<AskScreen />);
    await waitFor(() => expect(screen.getByTestId('ask-status')).toBeTruthy());
    expect(screen.getByText('Answered by Cloudflare')).toBeTruthy();
    expect(screen.getByText(/^Today: 12 of 300 free calls used\./)).toBeTruthy();
  });

  it('sends the trimmed question, shows the answer and the new count', async () => {
    answering();
    await render(<AskScreen />);
    await waitFor(() => expect(screen.getByTestId('ask-status')).toBeTruthy());
    await type(`  ${QUESTION} `);
    await press('ask-send');
    await waitFor(() => expect(screen.getByText(ANSWER)).toBeTruthy());
    expect(backend.sent(ASK)).toHaveLength(1);
    expect(backend.sent(ASK)[0]!.body).toEqual({ question: QUESTION, looked: [] });
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(screen.getByTestId('ask-question').props.value).toBe('');
    await waitFor(() => expect(screen.getByText(/^Today: 13 of 300/)).toBeTruthy());
  });

  it('hands a question to Claude, and asks nothing itself', async () => {
    answering();
    await render(<AskScreen />);
    await press('ask-claude');
    expect(screen.getByText(/^Type a question of at least/)).toBeTruthy();
    expect(Linking.openURL).not.toHaveBeenCalled();
    await type(QUESTION);
    await press('ask-claude');
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledTimes(1));
    expect(jest.mocked(Linking.openURL).mock.calls[0]![0]).toContain(encodeURIComponent(QUESTION));
    expect(backend.sent(ASK)).toHaveLength(0);
    // It stays there, to ask it here too.
    expect(screen.getByTestId('ask-question').props.value).toBe(QUESTION);
  });

  it('sends one question for a fast double tap', async () => {
    const slow = held();
    worker(() => slow.promise);
    await render(<AskScreen />);
    await type(QUESTION);
    await act(async () => {
      fireEvent.press(screen.getByTestId('ask-send'));
      fireEvent.press(screen.getByTestId('ask-send'));
    });
    expect(backend.sent(ASK)).toHaveLength(1);
    await act(async () => {
      slow.release(200, { answer: ANSWER });
      await settle();
    });
    expect(screen.getAllByText(ANSWER)).toHaveLength(1);
  });

  it('fills the field from an example', async () => {
    answering();
    await render(<AskScreen />);
    await press('ask-example-0');
    expect(screen.getByTestId('ask-question').props.value).toBe(
      'How much did I spend on restaurants last month?',
    );
  });

  it('sends nothing for a question that is too short', async () => {
    answering();
    await render(<AskScreen />);
    await type('hi');
    await press('ask-send');
    expect(screen.getByText('Type a question of at least 3 characters.')).toBeTruthy();
    expect(backend.sent(ASK)).toHaveLength(0);
  });

  it('says plainly when AI is switched off (409 ai_disabled)', async () => {
    worker(() => json(409, { error: 'ai_disabled', message: 'AI is turned off in Settings.' }));
    await render(<AskScreen />);
    await waitFor(() => expect(screen.getByTestId('ask-status')).toBeTruthy());
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByTestId('ask-failure-disabled')).toBeTruthy());
    expect(screen.getByTestId('ask-failure-disabled').props.children).toBe(
      'AI is switched off on your backend, so nothing was sent to any AI. To ask questions, turn on AI features in Settings, AI.',
    );
    expect(screen.queryByText(ANSWER)).toBeNull();
    // The question stays in the field so it can be sent once AI is on.
    expect(screen.getByTestId('ask-question').props.value).toBe(QUESTION);
    expect(backend.sent(STATUS_KEY).length).toBeGreaterThanOrEqual(2);
  });

  it('says plainly when the AI cannot be reached (503 ai_unavailable)', async () => {
    worker(() =>
      json(503, {
        error: 'ai_unavailable',
        message: 'Workers AI could not answer (Binding AI needs to be run remotely).',
      }),
    );
    await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByTestId('ask-failure-unavailable')).toBeTruthy());
    expect(screen.getByTestId('ask-failure-unavailable').props.children).toBe(
      'No answer. Workers AI could not answer (Binding AI needs to be run remotely).',
    );
  });

  it('offers no Ask while the status says AI is off', async () => {
    answering();
    backend.restore();
    worker(() => json(200, { answer: ANSWER }), { ...STATUS, enabled: false });
    await render(<AskScreen />);
    await waitFor(() => expect(screen.getByText('AI is off')).toBeTruthy());
    expect(screen.getByTestId('ask-send').props.accessibilityState.disabled).toBe(true);
    // Off is off, for a question that would leave the app too.
    expect(screen.queryByTestId('ask-claude')).toBeNull();
    expect(screen.getByTestId('ask-open-settings')).toBeTruthy();
    await type(QUESTION);
    await press('ask-send');
    expect(backend.sent(ASK)).toHaveLength(0);
  });

  it('keeps nothing on the device: no storage write, gone after the screen closes', async () => {
    answering();
    const view = await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByText(ANSWER)).toBeTruthy());
    const writes = (AsyncStorage.setItem as jest.Mock).mock.calls.map((c) => String(c[1]));
    expect(writes.some((w) => w.includes('coffee') || w.includes('84.20'))).toBe(false);
    await view.unmount();
    await render(<AskScreen />);
    await waitFor(() => expect(screen.getByTestId('ask-status')).toBeTruthy());
    expect(screen.queryByText(ANSWER)).toBeNull();
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it('drops an answer that arrives after the screen closed', async () => {
    const slow = held();
    worker(() => slow.promise);
    const view = await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await view.unmount();
    await act(async () => {
      slow.release(200, { answer: ANSWER });
      await settle();
    });
    await render(<AskScreen />);
    expect(screen.queryByText(ANSWER)).toBeNull();
  });

  it('clears the answers when the backend changes and ignores one asked of the old backend', async () => {
    const slow = held();
    let n = 0;
    worker(() => {
      n += 1;
      return n === 1 ? json(200, { answer: ANSWER }) : slow.promise;
    });
    await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByText(ANSWER)).toBeTruthy());
    await type('And in September?');
    await press('ask-send');
    await act(async () => {
      setBackendConfigForTests({ url: 'https://other.demo.test', token: 'other-token' });
      await settle();
    });
    expect(screen.queryByText(ANSWER)).toBeNull();
    await act(async () => {
      slow.release(200, { answer: 'September answer from the old backend.' });
      await settle();
    });
    expect(screen.queryByText('September answer from the old backend.')).toBeNull();
    expect(screen.queryByTestId('ask-answers')).toBeNull();
    expect(screen.queryByTestId('ask-failure-other')).toBeNull();
    expect(screen.queryByTestId('ask-waiting')).toBeNull();
  });

  it('sends the earlier turns with a follow-up', async () => {
    answering();
    await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByText(ANSWER)).toBeTruthy());
    await type('And in September?');
    await press('ask-send');
    await waitFor(() => expect(backend.sent(ASK)).toHaveLength(2));
    expect(backend.sent(ASK)[1]!.body).toEqual({
      question: 'And in September?',
      history: [{ question: QUESTION, answer: ANSWER }],
      looked: [],
    });
  });

  it('starts a new conversation on request, with no history sent', async () => {
    answering();
    await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByText(ANSWER)).toBeTruthy());
    await press('ask-clear');
    expect(screen.queryByText(ANSWER)).toBeNull();
    await type('What about groceries?');
    await press('ask-send');
    await waitFor(() => expect(backend.sent(ASK)).toHaveLength(2));
    expect(backend.sent(ASK)[1]!.body).toEqual({
      question: 'What about groceries?',
      looked: [],
    });
  });
});

describe('looking things up', () => {
  const COFFEE = {
    label: 'Purchases in Coffee, October 2026',
    found: '9 found. Spending $84.20, income $0.00.',
    filter: { categoryIds: ['cat_coffee'], from: '2026-10-01', to: '2026-10-31' },
  };
  const GOALS = { label: 'Goals', found: 'No goals yet.' };

  /** Looks both up first, then waits with its answer until it is let go. */
  async function lookingUp() {
    const answer = held();
    let round = 0;
    worker(() => {
      round += 1;
      if (round === 1) return json(200, { answer: '', looked: [COFFEE] });
      if (round === 2) return json(200, { answer: '', looked: [GOALS] });
      return answer.promise;
    });
    await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByText('Goals')).toBeTruthy());
    return answer;
  }

  it('shows each look-up as it goes, and answers from all of them', async () => {
    const answer = await lookingUp();
    expect(screen.getByTestId('ask-waiting')).toBeTruthy();
    expect(screen.getByText('Reading what was found...')).toBeTruthy();
    const sent = ({ label, found }: { label: string; found: string }) => ({ label, found });
    expect(backend.sent(ASK).map((c) => (c.body as { looked: unknown }).looked)).toEqual([
      [],
      [sent(COFFEE)],
      [sent(COFFEE), sent(GOALS)],
    ]);
    await act(async () => {
      answer.release(200, { answer: ANSWER });
      await settle();
    });
    expect(screen.getByText(ANSWER)).toBeTruthy();
    expect(screen.queryByTestId('ask-waiting')).toBeNull();
    expect(screen.getByText('Looked up')).toBeTruthy();
    expect(screen.getByText(COFFEE.label)).toBeTruthy();
  });

  it('opens what it found in Transactions, to check the answer against', async () => {
    const answer = await lookingUp();
    // Only a look-up of transactions has a list to open.
    expect(screen.getAllByTestId('ask-looked')).toHaveLength(1);
    await press('ask-looked');
    const path = String((goTo as jest.Mock).mock.calls[0]![0]);
    expect(path).toContain('cat_coffee');
    expect(path).toContain('2026-10-31');
    await act(async () => {
      answer.release(200, { answer: ANSWER });
      await settle();
    });
  });

  it('stops when told to, and keeps the question to ask it another way', async () => {
    const answer = await lookingUp();
    await press('ask-stop');
    expect(screen.queryByTestId('ask-waiting')).toBeNull();
    expect(screen.getByTestId('ask-question').props.value).toBe(QUESTION);
    await act(async () => {
      answer.release(200, { answer: '', looked: [GOALS] });
      await settle();
    });
    expect(backend.sent(ASK)).toHaveLength(3);
    expect(screen.queryByTestId('ask-answers')).toBeNull();
    expect(screen.queryByText('Goals')).toBeNull();
  });

  it('gives up on an AI that only ever looks things up', async () => {
    let n = 0;
    worker(() => {
      n += 1;
      return json(200, { answer: '', looked: [{ label: `Thing ${n}`, found: 'None found.' }] });
    });
    await render(<AskScreen />);
    await type(QUESTION);
    await press('ask-send');
    await waitFor(() => expect(screen.getByTestId('ask-failure-other')).toBeTruthy());
    expect(backend.sent(ASK)).toHaveLength(12);
    expect(screen.getByTestId('ask-question').props.value).toBe(QUESTION);
  });

  it('offers questions this backend can answer, and says what is sent', async () => {
    worker(() => json(200, { answer: ANSWER }), { ...STATUS, keys: {} });
    await render(<AskScreen />);
    await waitFor(() =>
      expect(screen.getByText('What were my biggest purchases last month?')).toBeTruthy(),
    );
    expect(screen.getByText(/the AI looks up the transactions, bills, holdings/)).toBeTruthy();
  });
});

describe('a question typed on another page', () => {
  it('is sent once, as soon as the page is there', async () => {
    answering();
    setPendingQuestion(QUESTION);
    await render(<AskScreen />);
    await waitFor(() => expect(screen.getByText(ANSWER)).toBeTruthy());
    expect(backend.sent(ASK)).toHaveLength(1);
    expect(backend.sent(ASK)[0]!.body).toEqual({ question: QUESTION, looked: [] });
  });

  it('is sent from a page that is already open', async () => {
    answering();
    await render(<AskScreen />);
    await act(() => setPendingQuestion(QUESTION));
    await waitFor(() => expect(screen.getByText(ANSWER)).toBeTruthy());
    expect(backend.sent(ASK)).toHaveLength(1);
  });
});
