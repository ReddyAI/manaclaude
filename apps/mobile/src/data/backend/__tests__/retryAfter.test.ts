import { setBackendConfigForTests } from '../config';
import { api, BackendError, retryAfterMs } from '../client';
import { fakeBackend } from './helpers';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

let backend: ReturnType<typeof fakeBackend>;
beforeEach(() => setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' }));
afterEach(() => backend?.restore());

const limited = (retryAfter?: string) =>
  new Response(JSON.stringify({ error: 'rate_limited', message: 'Too many requests.' }), {
    status: 429,
    headers: {
      'content-type': 'application/json',
      ...(retryAfter === undefined ? {} : { 'retry-after': retryAfter }),
    },
  });

async function failure(retryAfter?: string): Promise<BackendError> {
  backend = fakeBackend({ 'GET /v1/link/sophtron/link_1': () => limited(retryAfter) });
  try {
    await api('GET', '/v1/link/sophtron/link_1');
  } catch (e) {
    return e as BackendError;
  }
  throw new Error('expected a 429');
}

describe('Retry-After on a 429', () => {
  it('reads whole seconds, zero included', async () => {
    expect((await failure('7')).retryAfterMs).toBe(7000);
    expect((await failure('0')).retryAfterMs).toBe(0);
  });

  it('leaves it unset for an older Worker or an unreadable header', async () => {
    expect((await failure()).retryAfterMs).toBeUndefined();
    expect((await failure('soon')).retryAfterMs).toBeUndefined();
    expect(retryAfterMs('1.5')).toBeUndefined();
    expect(retryAfterMs(' 12 ')).toBe(12_000);
  });

  it('ignores the header on other errors', async () => {
    backend = fakeBackend({
      'GET /v1/x': () =>
        new Response('{"error":"internal"}', { status: 500, headers: { 'retry-after': '9' } }),
    });
    await expect(api('GET', '/v1/x')).rejects.toMatchObject({
      status: 500,
      retryAfterMs: undefined,
    });
  });
});
