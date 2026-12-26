import { fakeBackend, json } from '../backend/__tests__/helpers';
import { api } from '../backend/client';
import { setBackendConfigForTests } from '../backend/config';
import { keptInTheEnd, keptSoFar, noteKept } from '../kept';
import { updateSettings } from '../settingsStore';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

let backend: ReturnType<typeof fakeBackend>;
beforeEach(() => {
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
});
afterEach(() => backend?.restore());

async function keeps(method: string, path: string, status = 200): Promise<boolean> {
  backend = fakeBackend({ [`${method} ${path}`]: () => json(status, {}) });
  const since = keptSoFar();
  const answer = api(method, path, {}).catch(() => {});
  const kept = await keptInTheEnd(since);
  await answer;
  backend.restore();
  return kept;
}

it.each([
  ['POST', '/v1/cash'],
  ['PATCH', '/v1/transactions/t1'],
  ['PUT', '/v1/budgets'],
  ['DELETE', '/v1/goals/g1'],
])('counts %s %s once it has arrived', async (method, path) => {
  expect(await keeps(method, path)).toBe(true);
  expect(await keeps(method, path, 500)).toBe(false);
});

it.each([
  ['GET', '/v1/dataset'],
  ['POST', '/v1/assistant/step'],
  ['POST', '/v1/ai/ask'],
  ['POST', '/v1/ai/try'],
  ['POST', '/v1/ai/plan/start'],
  ['POST', '/v1/fx/refresh'],
  ['PATCH', '/v1/settings'],
  ['POST', '/v1/rules/preview'],
])('leaves out %s %s, which keeps nothing', async (method, path) => {
  expect(await keeps(method, path)).toBe(false);
});

it('counts what is kept on this phone, and only what came after', async () => {
  noteKept();
  const since = keptSoFar();
  expect(await keptInTheEnd(since)).toBe(false);
  updateSettings({ weekStartsOn: 1 });
  expect(await keptInTheEnd(since)).toBe(true);
  expect(await keptInTheEnd(keptSoFar())).toBe(false);
});
