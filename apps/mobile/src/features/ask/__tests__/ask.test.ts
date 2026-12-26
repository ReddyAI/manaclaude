import type { AiStatusResponse } from '@manaclaude/shared';
import { BackendError } from '../../../data/backend/client';
import { askFailure, askHistory, questionProblem, statusLines } from '../ask';

const status = (patch: Partial<AiStatusResponse> = {}): AiStatusResponse => ({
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
  ...patch,
});

describe('questionProblem', () => {
  it('takes 3 to 500 characters after trimming', () => {
    expect(questionProblem('  hi ')).toMatch(/at least 3/);
    expect(questionProblem('why')).toBeNull();
    expect(questionProblem('x'.repeat(500))).toBeNull();
    expect(questionProblem('x'.repeat(501))).toMatch(/at most 500/);
  });
});

describe('statusLines', () => {
  it('says what answers and today’s use against the limit', () => {
    const s = statusLines(status());
    expect(s.headline).toBe('Answered by Cloudflare');
    expect(s.lines[0]).toMatch(/^Today: 12 of 300 free calls used\. Every AI job/);
  });

  it('names the model and how hard it thinks', () => {
    const configured = { ...status().configured, anthropic: true };
    const s = statusLines(
      status({ provider: 'anthropic', configured, model: 'claude-opus-5-6', thinking: 'max' }),
    );
    expect(s.headline).toBe('Answered by Claude Opus 5.6, max thinking');
    expect(s.lines).toEqual([
      'Each question is billed to your key, by its length and how much it thinks.',
    ]);
  });

  it('says what a ChatGPT plan pays for, and when none is linked', () => {
    const configured = { ...status().configured, chatgpt_plan: true };
    expect(statusLines(status({ provider: 'chatgpt_plan', configured }))).toEqual({
      headline: 'Answered by ChatGPT',
      lines: [
        "Each question counts toward your ChatGPT plan's limits, by its length and how much it thinks.",
      ],
    });
    expect(statusLines(status({ provider: 'chatgpt_plan' })).lines[0]).toMatch(/plan isn't linked/);
  });

  it('says when AI is off and nothing is sent', () => {
    expect(statusLines(status({ enabled: false })).headline).toBe('AI is off');
  });

  it('says when the chosen service has no key', () => {
    const s = statusLines(status({ provider: 'anthropic' }));
    expect(s.headline).toBe('Answered by Claude');
    expect(s.lines[0]).toBe('It has no key yet. Add one in Settings, AI.');
    expect(statusLines(status({ provider: 'openai_compatible' })).headline).toBe(
      'Answered by another service',
    );
  });

  it('says when today’s allowance is used up', () => {
    expect(statusLines(status({ workersAiCallsToday: 300 })).lines.at(-1)).toMatch(/used up/);
  });
});

describe('askFailure', () => {
  it('puts 409 ai_disabled and 503 ai_unavailable in plain words', () => {
    expect(
      askFailure(new BackendError(409, 'ai_disabled', 'AI is turned off in Settings.')),
    ).toEqual({
      kind: 'disabled',
      text: 'AI is switched off on your backend, so nothing was sent to any AI. To ask questions, turn on AI features in Settings, AI.',
    });
    expect(
      askFailure(
        new BackendError(503, 'ai_unavailable', 'Workers AI is not bound to this backend.'),
      ),
    ).toEqual({
      kind: 'unavailable',
      text: 'No answer. Workers AI is not bound to this backend.',
    });
    expect(askFailure(new BackendError(0, 'late', 'Too late.')).text).toContain(
      'the app stopped waiting',
    );
  });

  it('passes anything else on as the plain error', () => {
    expect(askFailure(new BackendError(0, 'offline', "The backend can't be reached."))).toEqual({
      kind: 'other',
      text: "No answer. The backend can't be reached.",
    });
    expect(askFailure(new BackendError(409, 'needs_repair', 'x')).kind).toBe('other');
  });
});

describe('askHistory', () => {
  const turn = (n: number, answer = `Answer ${n}.`) => ({ question: `Question ${n}?`, answer });

  it('sends nothing for the first question', () => {
    expect(askHistory([])).toEqual([]);
  });

  it('keeps the newest five turns, oldest first', () => {
    // The screen lists the newest at the top.
    const list = [7, 6, 5, 4, 3, 2, 1].map((n) => turn(n));
    expect(askHistory(list).map((t) => t.question)).toEqual([
      'Question 3?',
      'Question 4?',
      'Question 5?',
      'Question 6?',
      'Question 7?',
    ]);
  });

  it('drops older turns first to stay within 8000 characters', () => {
    const long = (n: number) => turn(n, 'x'.repeat(3000));
    expect(askHistory([long(3), long(2), long(1)]).map((t) => t.question)).toEqual([
      'Question 2?',
      'Question 3?',
    ]);
  });

  it('stops at a turn the backend would refuse, so the question still goes', () => {
    expect(askHistory([turn(2), turn(1, 'x'.repeat(4001))])).toEqual([turn(2)]);
    expect(askHistory([turn(1, 'x'.repeat(4001))])).toEqual([]);
  });
});
