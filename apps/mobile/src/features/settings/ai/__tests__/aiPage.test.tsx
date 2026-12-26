import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import {
  DEFAULT_SETTINGS,
  type AiModelsResponse,
  type AiProvider,
  type AiStatusResponse,
} from '@manaclaude/shared';
import { fakeBackend, json } from '../../../../data/backend/__tests__/helpers';
import { setBackendConfigForTests } from '../../../../data/backend/config';
import { getSettings, updateSettings } from '../../../../data/settingsStore';
import { goTo } from '../../../../navigation/navigate';
import { aiStatusStore } from '../../../ask/aiStatus';
import { AiSection } from '../../sections/AiSection';
import { aiModelStores } from '../aiApi';

jest.mock('../../../../navigation/navigate', () => ({ goTo: jest.fn() }));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => true) }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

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
  keys: {},
  workersAiCallsToday: 0,
  workersAiDailyLimit: 300,
  ...patch,
});
const withKey = (provider: AiProvider, from: 'app' | 'backend' = 'app') =>
  status({
    keys: { [provider]: from },
    configured: { ...status().configured, [provider]: true },
  });

const MODELS: AiModelsResponse = {
  provider: 'anthropic',
  usual: 'claude-opus-5-6',
  models: [
    {
      id: 'claude-fable-5-2',
      name: 'Claude Fable 5.2',
      thinking: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
      id: 'claude-opus-5-6',
      name: 'Claude Opus 5.6',
      thinking: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    { id: 'claude-older', name: 'Claude Older', thinking: ['low', 'medium', 'high'] },
  ],
};

let backend: ReturnType<typeof fakeBackend>;
function worker(
  first: AiStatusResponse,
  more: Record<string, () => Response> = {},
  offers: Partial<Record<AiProvider, AiModelsResponse>> = {},
) {
  backend = fakeBackend({
    'GET /v1/ai/status': () => json(200, first),
    'GET /v1/ai/models': ({ search }) => {
      const provider = new URLSearchParams(search).get('provider') as AiProvider;
      return json(200, { anthropic: MODELS, ...offers }[provider]);
    },
    ...more,
  });
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const see = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeTruthy());

beforeEach(async () => {
  jest.clearAllMocks();
  aiStatusStore.reset();
  for (const store of Object.values(aiModelStores)) store.reset();
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  await act(() => updateSettings({ ...DEFAULT_SETTINGS, aiChoices: undefined }));
});
afterEach(() => {
  backend?.restore();
  setBackendConfigForTests({ url: '', token: '' });
});

const SPENT =
  "Your ChatGPT plan's limit is used up for now. ChatGPT's settings, Usage, show when there is more.";

it('opens the usage page in ChatGPT when the limit of a plan is used up', async () => {
  await act(() => updateSettings({ aiProvider: 'anthropic' }));
  let spent = true;
  worker(withKey('anthropic'), {
    'POST /v1/ai/try': () =>
      spent
        ? json(503, { error: 'ai_unavailable', message: SPENT, trouble: 'plan_limit' })
        : json(503, { error: 'ai_unavailable', message: 'Claude gave no answer.' }),
  });
  await render(<AiSection />);
  await see('Claude Opus 5.6');
  await press('ai-try');
  await see(SPENT);
  await press('ai-manage-usage');
  expect(Linking.openURL).toHaveBeenCalledWith('https://chatgpt.com/settings/usage');
  spent = false;
  await press('ai-try');
  await see('Claude gave no answer.');
  expect(screen.queryByTestId('ai-manage-usage')).toBeNull();
});

it('says what is missing without a backend, and opens where to set it up', async () => {
  setBackendConfigForTests({ url: '', token: '' });
  await render(<AiSection />);
  expect(screen.getByTestId('ai-no-backend')).toHaveTextContent(/isn't connected to one/);
  // Nothing can be ticked that would do nothing.
  await press('ai-service-anthropic');
  expect(getSettings().aiProvider).toBe('workers_ai');
  await press('needs-backend-open');
  expect(goTo).toHaveBeenCalledWith('/settings/backend');
  await act(() => setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' }));
  worker(status());
  await waitFor(() => expect(screen.queryByTestId('ai-no-backend')).toBeNull());
  await press('ai-service-anthropic');
  expect(getSettings().aiProvider).toBe('anthropic');
});

const FREE: AiModelsResponse = {
  provider: 'workers_ai',
  usual: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  models: [
    {
      id: '@cf/openai/gpt-oss-120b',
      name: 'gpt-oss-120b',
      thinking: ['low', 'medium', 'high'],
      note: 'By OpenAI. Thinks before it answers',
    },
    {
      id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      name: 'Llama 3.3 70B',
      thinking: [],
      note: 'By Meta. Answers without thinking first',
    },
  ],
};

it('offers the free models of Cloudflare, and thinking for the ones that think', async () => {
  const tried: unknown[] = [];
  worker(
    status(),
    {
      'POST /v1/ai/try': () => {
        tried.push(backend.calls.at(-1)?.body);
        return json(200, { model: 'm', thinking: null, seconds: 1, passed: true, answers: true });
      },
    },
    { workers_ai: FREE },
  );
  await render(<AiSection />);
  await see('Llama 3.3 70B');
  expect(screen.queryByTestId('ai-thinking')).toBeNull();
  await press('ai-model');
  await see(/These cost nothing/);
  await see('By OpenAI. Thinks before it answers');
  await press('ai-model-@cf/openai/gpt-oss-120b');
  expect(getSettings().aiChoices?.workers_ai).toEqual({ model: '@cf/openai/gpt-oss-120b' });
  await waitFor(() => expect(screen.getByTestId('ai-thinking')).toHaveTextContent(/Medium/));
  await press('ai-thinking');
  await press('ai-thinking-high');
  await press('ai-try');
  await waitFor(() => expect(tried).toHaveLength(1));
  expect(tried[0]).toEqual({
    provider: 'workers_ai',
    model: '@cf/openai/gpt-oss-120b',
    thinking: 'high',
  });
  // Back to one that doesn't think: the level picked for the other isn't sent along.
  await press('ai-model');
  await press('ai-model-@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  await press('ai-try');
  await waitFor(() => expect(tried).toHaveLength(2));
  expect(tried[1]).toEqual({ provider: 'workers_ai' });
});

it('offers no list for Cloudflare on a backend from before it had one', async () => {
  worker(status(), {}, { workers_ai: { ...FREE, models: [] } });
  await render(<AiSection />);
  await waitFor(() => expect(backend.calls.some((r) => /models/.test(r.path))).toBe(true));
  await waitFor(() => expect(screen.getByTestId('ai-try')).toBeTruthy());
  expect(screen.queryByTestId('ai-model')).toBeNull();
});

it('takes a key, tries it on the backend and then offers its models', async () => {
  let saved = false;
  worker(status(), {
    'PUT /v1/ai/keys/anthropic': () => {
      if (!saved) {
        saved = true;
        return json(503, {
          error: 'ai_unavailable',
          message: "Claude didn't accept the key. Add it again in Settings, AI.",
        });
      }
      return json(200, withKey('anthropic'));
    },
  });
  await render(<AiSection />);
  await press('ai-service-anthropic');
  expect(getSettings().aiProvider).toBe('anthropic');
  await see('Add yours');
  // No model to pick before there is a key to ask with.
  expect(screen.queryByTestId('ai-model')).toBeNull();
  // A Claude plan pays for no answers here, and it says where it does.
  expect(screen.getByTestId('ai-claude-plan')).toHaveTextContent(/then use Ask Claude/);

  await press('ai-key');
  await press('ai-key-page');
  expect(Linking.openURL).toHaveBeenCalledWith('https://platform.claude.com/keys/api-keys');
  await press('ai-key-save');
  expect(screen.getByTestId('ai-key-error').props.children).toBe('Paste the key first.');
  const field = screen.getByTestId('ai-key-value');
  expect(field.props.secureTextEntry).toBe(true);
  await fireEvent.changeText(field, ' made-up-key-123 ');
  await press('ai-key-save');
  await waitFor(() =>
    expect(screen.getByTestId('ai-key-error').props.children).toMatch(/didn't accept the key/),
  );
  await press('ai-key-save');
  await see('Saved');
  expect(backend.sent('PUT /v1/ai/keys/anthropic').map((c) => c.body)).toEqual([
    { key: 'made-up-key-123' },
    { key: 'made-up-key-123' },
  ]);
  // The key is in no field and in no setting any more.
  expect(JSON.stringify(getSettings())).not.toContain('made-up-key');
  await see('Claude Opus 5.6');
  await see('Medium');
});

it('picks the model and how hard it thinks, and tries exactly that', async () => {
  await act(() => updateSettings({ aiProvider: 'anthropic' }));
  worker(withKey('anthropic'), {
    'POST /v1/ai/try': () =>
      json(200, {
        model: 'claude-fable-5-2',
        thinking: 'max',
        seconds: 21.4,
        passed: true,
        answers: true,
        did: null,
      }),
  });
  await render(<AiSection />);
  await see('Claude Opus 5.6');
  await press('ai-model');
  await press('ai-model-claude-fable-5-2');
  await press('ai-thinking');
  await press('ai-thinking-max');
  expect(getSettings().aiChoices).toEqual({
    anthropic: { model: 'claude-fable-5-2', thinking: 'max' },
  });
  await press('ai-try');
  await see(
    'Claude Fable 5.2 answers questions and can press buttons. It took 21.4 seconds for the practice page with max thinking.',
  );
  expect(backend.sent('POST /v1/ai/try')[0]!.body).toEqual({
    provider: 'anthropic',
    model: 'claude-fable-5-2',
    thinking: 'max',
  });

  // A model that takes less: the page shows what it will really use.
  await press('ai-model');
  await press('ai-model-claude-older');
  await waitFor(() => expect(screen.queryByText(/answered a practice page/)).toBeNull());
  await press('ai-thinking');
  expect(screen.queryByTestId('ai-thinking-max')).toBeNull();
  expect(screen.getByTestId('ai-thinking-high')).toBeTruthy();
  // Back to the usual one, which goes along when the app gets a better one.
  await press('ai-model');
  await press('ai-model-claude-opus-5-6');
  expect(getSettings().aiChoices).toEqual({ anthropic: { thinking: 'max' } });
});

it('takes a model by its id when it is not on the list', async () => {
  await act(() => updateSettings({ aiProvider: 'openai' }));
  worker(
    withKey('openai', 'backend'),
    {},
    { openai: { provider: 'openai', usual: 'gpt-6.2-sol', models: [] } },
  );
  await render(<AiSection />);
  await see('Set on your backend');
  await see('GPT-6.2 Sol');
  await press('ai-model');
  await fireEvent.changeText(screen.getByTestId('ai-model-text'), ' gpt-7-new ');
  await press('ai-model-typed');
  expect(getSettings().aiChoices).toEqual({ openai: { model: 'gpt-7-new' } });
  await see('GPT-7 New');
  // Remove is for keys that were saved here.
  await press('ai-key');
  expect(screen.queryByTestId('ai-key-remove')).toBeNull();
});

it('asks before it removes a key', async () => {
  await act(() => updateSettings({ aiProvider: 'anthropic' }));
  worker(withKey('anthropic'), { 'DELETE /v1/ai/keys/anthropic': () => json(200, status()) });
  await render(<AiSection />);
  await see('Saved');
  await press('ai-key');
  await press('ai-key-remove');
  expect(backend.sent('DELETE /v1/ai/keys/anthropic')).toHaveLength(0);
  await press('ai-key-remove-confirm');
  await see('Add yours');
});

it('needs an address for another service', async () => {
  await act(() => updateSettings({ aiProvider: 'openai_compatible' }));
  worker(
    status(),
    { 'PUT /v1/ai/keys/openai_compatible': () => json(200, withKey('openai_compatible')) },
    {
      openai_compatible: {
        provider: 'openai_compatible',
        usual: 'gpt-6.2-sol',
        models: [{ id: 'maker/one', name: 'maker/one', thinking: null }],
      },
    },
  );
  await render(<AiSection />);
  await see('Add yours');
  await press('ai-key');
  await fireEvent.changeText(screen.getByTestId('ai-key-value'), 'made-up-key-123');
  await press('ai-key-save');
  expect(screen.getByTestId('ai-key-error').props.children).toMatch(/address of the service/);
  await fireEvent.changeText(screen.getByTestId('ai-key-address'), 'https://ai.example.test/v1');
  await press('ai-key-save');
  await see('Pick one');
  expect(backend.sent('PUT /v1/ai/keys/openai_compatible')[0]!.body).toEqual({
    key: 'made-up-key-123',
    address: 'https://ai.example.test/v1',
  });
  await see('Up to the service');
});

describe('a ChatGPT plan', () => {
  const PLAN = {
    account: 'made.up@example.test',
    linkedAt: '2026-11-04T18:00:00.000Z',
    ended: false,
  };
  const linked = (patch: Partial<AiStatusResponse> = {}): AiStatusResponse => ({
    ...withKey('chatgpt_plan'),
    plan: PLAN,
    ...patch,
  });
  const offers = {
    chatgpt_plan: {
      provider: 'chatgpt_plan' as const,
      usual: 'gpt-6.2-sol',
      models: [{ id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', thinking: ['low' as const] }],
    },
  };
  const PAGE = 'https://auth.openai.com/api/accounts/authorize?state=made-up';
  const LAST = 'http://127.0.0.1:1455/auth/callback?code=made-up&state=made-up';

  it('is linked with the address its sign-in ends on, and shares a row with the key', async () => {
    let tries = 0;
    worker(
      status({ plan: null }),
      {
        'POST /v1/ai/plan/start': () => json(200, { url: PAGE, returnsTo: LAST.split('?')[0] }),
        'POST /v1/ai/plan/finish': () =>
          (tries += 1) === 1
            ? json(400, { error: 'plan_address', message: "That isn't the address." })
            : json(200, linked()),
      },
      offers,
    );
    await render(<AiSection />);
    await see('By OpenAI, needs your plan or a key');
    expect(screen.queryByTestId('ai-service-chatgpt_plan')).toBeNull();
    await press('ai-service-openai');
    expect(getSettings().aiProvider).toBe('chatgpt_plan');
    await see('Link yours');
    expect(screen.queryByTestId('ai-model')).toBeNull();

    await press('ai-plan');
    await press('ai-plan-data-controls');
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://chatgpt.com/#settings/DataControls');
    await press('ai-plan-sign-in');
    await waitFor(() => expect(Linking.openURL).toHaveBeenLastCalledWith(PAGE));
    await waitFor(() => expect(screen.getByTestId('ai-plan-address')).toBeTruthy());
    await press('ai-plan-link');
    await see('Paste the address first.');
    await fireEvent.changeText(screen.getByTestId('ai-plan-address'), ` ${LAST}\n`);
    await press('ai-plan-link');
    await see("That isn't the address.");
    await press('ai-plan-link');
    await see('By OpenAI, your plan is linked');
    expect(backend.sent('POST /v1/ai/plan/finish').map((c) => c.body)).toEqual([
      { address: LAST },
      { address: LAST },
    ]);
    // What the sheet says now, and what can be picked behind it.
    await see('Wed, Nov 4, 2026');
    await see('GPT-6.2 Sol');

    await fireEvent.press(screen.getByRole('radio', { name: 'API key' }));
    expect(getSettings().aiProvider).toBe('openai');
    await see('Add yours');
    // A linked plan is what ChatGPT means the next time.
    await press('ai-service-anthropic');
    await press('ai-service-openai');
    expect(getSettings().aiProvider).toBe('chatgpt_plan');
  });

  it('is unlinked after asking once more, and says when ChatGPT was not told', async () => {
    await act(() => updateSettings({ aiProvider: 'chatgpt_plan' }));
    worker(
      linked(),
      {
        'DELETE /v1/ai/plan': () => json(200, { status: status({ plan: null }), told: false }),
      },
      offers,
    );
    await render(<AiSection />);
    await see(PLAN.account);
    await press('ai-plan');
    await press('ai-plan-usage');
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://chatgpt.com/settings/usage');
    await press('ai-plan-unlink');
    expect(backend.sent('DELETE /v1/ai/plan')).toHaveLength(0);
    await press('ai-plan-unlink-confirm');
    await see(/Unlinked here, but ChatGPT couldn't be told/);
    await see('Link yours');
    expect(screen.getByTestId('ai-plan-sign-in')).toBeTruthy();
  });

  it('says when ChatGPT ended the link', async () => {
    await act(() => updateSettings({ aiProvider: 'chatgpt_plan' }));
    worker(status({ plan: { ...PLAN, ended: true } }));
    await render(<AiSection />);
    await see('Ended. Link it again');
    await press('ai-plan');
    await see(/The link has ended/);
    expect(screen.getByTestId('ai-plan-sign-in')).toBeTruthy();
  });

  it('is not offered on a backend that cannot link one', async () => {
    worker(status());
    await render(<AiSection />);
    await see('By OpenAI, needs your key');
    await press('ai-service-openai');
    expect(getSettings().aiProvider).toBe('openai');
    await see('Add yours');
    expect(screen.queryByRole('radio', { name: 'Your plan' })).toBeNull();
  });
});

it('says what a backend from before this needs, and still lets you switch', async () => {
  const { keys: _, ...old } = withKey('openai');
  worker(old);
  await render(<AiSection />);
  await press('ai-service-openai');
  await see(/once your backend is updated. Until then it uses what was set/);
  await press('ai-service-anthropic');
  await see(/The backend you have has no key for it/);
  expect(screen.queryByTestId('ai-key')).toBeNull();
});
