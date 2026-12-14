import { describe, expect, it } from 'vitest';
import {
  finishTradeRepublicLogin,
  startTradeRepublicLogin,
  tradeRepublicSessionCookie,
} from '../src/link';
import { rentcastExternalId, realieExternalId } from '../src/adapters';
import { ConnectorRateLimitedError, LinkInputError, ProviderDataError } from '../src/errors';
import { fakeFetch, makeCtx } from './helpers/fakeFetch';

// Every number, PIN, code and cookie below is invented for the tests.
const TR = 'api.traderepublic.com';

describe('Trade Republic login', () => {
  it('reads tr_session from a header that holds several cookies', () => {
    expect(
      tradeRepublicSessionCookie(
        'tr_refresh=r1; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT, tr_session=s-123; Path=/',
      ),
    ).toBe('tr_session=s-123');
    expect(tradeRepublicSessionCookie('other=1')).toBeNull();
    expect(tradeRepublicSessionCookie(null)).toBeNull();
  });

  it('checks the phone and PIN shape before calling anyone', async () => {
    const fetch = fakeFetch({});
    const ctx = makeCtx({}, fetch);
    await expect(
      startTradeRepublicLogin(ctx, { phoneNumber: '015100000000', pin: '1234' }),
    ).rejects.toBeInstanceOf(LinkInputError);
    await expect(
      startTradeRepublicLogin(ctx, { phoneNumber: '+4915100000000', pin: '12a4' }),
    ).rejects.toBeInstanceOf(LinkInputError);
    expect(fetch.calls).toHaveLength(0);
  });

  it('turns a rate limit into a wait, and a message never quotes the PIN', async () => {
    const fetch = fakeFetch({
      [`POST ${TR}/api/v1/auth/web/login`]: {
        status: 429,
        json: { errors: [{ errorCode: 'TOO_MANY_REQUESTS', meta: { nextAttemptInSeconds: 40 } }] },
      },
    });
    const err = await startTradeRepublicLogin(makeCtx({}, fetch), {
      phoneNumber: '+4915100000000',
      pin: '9381',
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConnectorRateLimitedError);
    expect((err as ConnectorRateLimitedError).retryAfterSeconds).toBe(40);
    expect(String((err as Error).message)).not.toContain('9381');
  });

  it('fails plainly when the code is accepted but no session cookie comes back', async () => {
    const fetch = fakeFetch({
      [`POST ${TR}/api/v1/auth/web/login/proc-1234-abcd/4321`]: { json: {} },
    });
    await expect(
      finishTradeRepublicLogin(makeCtx({}, fetch), 'proc-1234-abcd', '4321'),
    ).rejects.toBeInstanceOf(ProviderDataError);
  });
});

describe('property account ids', () => {
  it('match what the adapters report', () => {
    expect(rentcastExternalId('1 Demo St, Austin, TX')).toBe('rentcast_1 Demo St, Austin, TX');
    expect(realieExternalId('1 Demo St', 'tx')).toBe('realie_1 Demo St_TX');
  });
});
