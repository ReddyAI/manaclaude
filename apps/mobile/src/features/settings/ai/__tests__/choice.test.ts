import {
  DEFAULT_SETTINGS,
  type AiModelsResponse,
  type AiStatusResponse,
  type Settings,
} from '@manaclaude/shared';
import { aiInUse, chatGptWay, levelFor, pickedFor, tryText, withChoice } from '../choice';

const settings = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...patch });
const offer = (patch: Partial<AiModelsResponse> = {}): AiModelsResponse => ({
  provider: 'anthropic',
  usual: 'claude-opus-5-6',
  models: [
    {
      id: 'claude-opus-5-6',
      name: 'Claude Opus 5.6',
      thinking: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    { id: 'claude-older', name: 'Claude Older', thinking: ['low', 'medium', 'high'] },
  ],
  ...patch,
});

describe('ChatGPT, by plan or by key', () => {
  const way = (openai: boolean, chatgpt_plan: boolean, plan: AiStatusResponse['plan'] = null) =>
    chatGptWay({ plan, configured: { openai, chatgpt_plan } } as AiStatusResponse);

  it('goes with the plan, unless only a key is there', () => {
    expect(way(false, false)).toBe('chatgpt_plan');
    expect(way(true, true)).toBe('chatgpt_plan');
    expect(way(true, false)).toBe('openai');
  });

  it('never picks a plan on a backend that cannot link one', () => {
    expect(chatGptWay(null)).toBe('openai');
    expect(chatGptWay({ configured: {} } as AiStatusResponse)).toBe('openai');
  });
});

describe('what is picked for a service', () => {
  it('changes one part, keeps the other services, and goes back to the usual', () => {
    const before = settings({ aiChoices: { openai: { model: 'gpt-6.2-sol' } } });
    const { aiChoices } = withChoice(before, 'anthropic', { model: 'claude-opus-5-6' });
    expect(aiChoices).toEqual({
      openai: { model: 'gpt-6.2-sol' },
      anthropic: { model: 'claude-opus-5-6' },
    });
    const more = withChoice(settings({ aiChoices }), 'anthropic', { thinking: 'max' });
    expect(more.aiChoices!.anthropic).toEqual({ model: 'claude-opus-5-6', thinking: 'max' });
    const back = withChoice(settings(more), 'anthropic', { model: undefined });
    expect(back.aiChoices!.anthropic).toEqual({ thinking: 'max' });
  });

  it('shows the level the model really takes', () => {
    expect(levelFor(['low', 'medium', 'high'], 'max')).toBe('high');
    expect(levelFor(['high'], 'low')).toBe('high');
    const picked = settings({
      aiChoices: { anthropic: { model: 'claude-older', thinking: 'max' } },
    });
    expect(pickedFor(picked, 'anthropic', offer())).toEqual({
      model: { id: 'claude-older', name: 'Claude Older' },
      levels: ['low', 'medium', 'high'],
      thinking: 'high',
    });
  });

  it('names the usual one when nothing is picked, but not for a service it knows nothing of', () => {
    expect(pickedFor(settings(), 'anthropic', offer())).toMatchObject({
      model: { name: 'Claude Opus 5.6' },
      thinking: 'medium',
    });
    expect(pickedFor(settings(), 'anthropic', null).model).toBeNull();
    const other = offer({ provider: 'openai_compatible', usual: 'gpt-6.2-sol' });
    expect(pickedFor(settings(), 'openai_compatible', other)).toMatchObject({
      model: null,
      thinking: null,
    });
  });

  it('says in Settings what answers', () => {
    expect(aiInUse(settings())).toBe('Cloudflare');
    expect(aiInUse(settings({ aiProvider: 'openai' }))).toBe('ChatGPT');
    expect(aiInUse(settings({ aiProvider: 'openai_compatible' }))).toBe('another service');
    expect(
      aiInUse(
        settings({ aiProvider: 'openai', aiChoices: { openai: { model: 'gpt-6.3-astra' } } }),
      ),
    ).toBe('GPT-6.3 Astra');
  });
});

describe('how a try-out went', () => {
  const got = { model: 'gpt-6.2-sol', thinking: 'medium' as const, seconds: 3.2, passed: true };

  it('says whether it answers, and whether it can press buttons', () => {
    const asked = { provider: 'openai', thinking: 'medium' } as const;
    expect(tryText(asked, { ...got, answers: true, did: null })).toBe(
      'GPT-6.2 Sol answers questions and can press buttons. It took 3.2 seconds for the practice page with medium thinking.',
    );
    expect(
      tryText(
        { provider: 'workers_ai' },
        {
          ...got,
          thinking: null,
          seconds: 0.4,
          passed: false,
          answers: true,
          did: 'said it was done, with nothing saved',
        },
      ),
    ).toBe(
      "GPT-6.2 Sol answers questions, but it can't press buttons. In place of pressing Save on a practice page, it said it was done, with nothing saved. A stronger model or more thinking helps. It took under a second for the practice page.",
    );
    expect(
      tryText(asked, { ...got, passed: false, answers: true, did: 'asked "Which?"' }),
    ).toContain('it asked "Which?" A stronger model');
    expect(tryText(asked, { ...got, answers: false, did: null })).toContain(
      'can press buttons, but it got a plain question about money wrong',
    );
    expect(tryText(asked, { ...got, passed: false, answers: false, did: 'waited' })).toContain(
      "got a plain question about money wrong, and it can't press buttons either.",
    );
  });

  it('is a sentence for a backend that has not asked a question yet', () => {
    expect(tryText({ provider: 'openai', thinking: 'medium' }, got)).toBe(
      'GPT-6.2 Sol answered a practice page in 3.2 seconds with medium thinking, and pressed the right button.',
    );
    expect(
      tryText({ provider: 'workers_ai' }, { ...got, seconds: 0.4, thinking: null, passed: false }),
    ).toBe(
      "GPT-6.2 Sol answered a practice page in under a second, but didn't press the right button. A stronger model or more thinking helps.",
    );
  });

  it('says when the model took less than was picked', () => {
    expect(tryText({ provider: 'openai', thinking: 'max' }, { ...got, thinking: 'xhigh' })).toMatch(
      /It doesn't take max thinking, so it used the most it takes\.$/,
    );
  });
});
