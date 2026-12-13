import { beforeAll, describe, expect, it } from 'vitest';
import { resultsFromActivities } from '@manaclaude/shared';
import { coinbaseAdapter } from '../src/adapters/coinbase';
import { fromBase64, parsePem, signJwt, toBase64, toBase64Url } from '../src/util/crypto';
import { fakeFetch, fixture, makeConnection, makeCtx, type FakeCall } from './helpers/fakeFetch';
import {
  expectRepairOnExpiredToken,
  expectRepeatSyncIsQuiet,
  expectSyncShape,
} from './helpers/contract';
import { MemoryStore } from './helpers/store';

const H = 'api.coinbase.com/v2';

function ledgerFill(
  id: string,
  quantity: string,
  orderId = 'advanced-order',
  productId = 'DOGE-USD',
) {
  return {
    id,
    type: 'advanced_trade_fill',
    status: 'completed',
    created_at: '2026-05-01T10:00:00Z',
    amount: { amount: quantity, currency: 'DOGE' },
    native_amount: { amount: '99.99', currency: 'USD' },
    advanced_trade_fill: {
      order_id: orderId,
      product_id: productId,
      fill_price: '0.155',
      commission: '0.1',
    },
  };
}

function ledgerPage(data: readonly unknown[], next_uri: string | null = null) {
  return { json: { data, pagination: { next_uri } } };
}

function pem(label: string, der: Uint8Array): string {
  const b64 = toBase64(der).replace(/(.{64})/g, '$1\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----`;
}

async function ecKey(): Promise<{ pkcs8Pem: string; sec1Pem: string; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  // Find the ECPrivateKey inside PKCS8 (OCTET STRING 109 bytes -> SEQUENCE 107 bytes).
  let at = 0;
  for (let i = 0; i < pkcs8.length - 3; i++) {
    if (
      pkcs8[i] === 0x04 &&
      pkcs8[i + 1] === 0x6d &&
      pkcs8[i + 2] === 0x30 &&
      pkcs8[i + 3] === 0x6b
    )
      at = i + 2;
  }
  const inner = pkcs8.slice(at);
  const priv = inner.slice(7, 39);
  const pub = inner.slice(inner.length - 65);
  // The SEC1 form Coinbase hands out: version, private key, curve parameters, public key.
  const params = [0xa0, 0x0a, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
  const body = [
    0x02,
    0x01,
    0x01,
    0x04,
    0x20,
    ...priv,
    ...params,
    0xa1,
    0x44,
    0x03,
    0x42,
    0x00,
    ...pub,
  ];
  const sec1 = new Uint8Array([0x30, body.length, ...body]);
  return {
    pkcs8Pem: pem('PRIVATE KEY', pkcs8),
    sec1Pem: pem('EC PRIVATE KEY', sec1),
    publicKey: pair.publicKey,
  };
}

async function verifyEs256(jwt: string, publicKey: CryptoKey): Promise<boolean> {
  const [h, p, s] = jwt.split('.') as [string, string, string];
  return crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    fromBase64(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
}

describe('coinbase JWT signing', () => {
  it('signs ES256 with a PKCS8 PEM key', async () => {
    const { pkcs8Pem, publicKey } = await ecKey();
    const jwt = await signJwt(
      pkcs8Pem,
      { kid: 'organizations/o/apiKeys/k' },
      { sub: 'k', uri: 'GET api.coinbase.com/v2/user' },
    );
    const header = JSON.parse(atob(jwt.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/')));
    expect(header).toMatchObject({ alg: 'ES256', typ: 'JWT', kid: 'organizations/o/apiKeys/k' });
    expect(await verifyEs256(jwt, publicKey)).toBe(true);
  });

  it('accepts the SEC1 "EC PRIVATE KEY" form Coinbase hands out', async () => {
    const { sec1Pem, publicKey } = await ecKey();
    expect(parsePem(sec1Pem).label).toBe('EC PRIVATE KEY');
    const jwt = await signJwt(sec1Pem, { kid: 'k' }, { sub: 'k' });
    expect(await verifyEs256(jwt, publicKey)).toBe(true);
  });

  it('signs EdDSA with a base64 Ed25519 secret', async () => {
    const pair = (await crypto.subtle.generateKey('Ed25519', true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    const seed = pkcs8.slice(-32);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const secret = toBase64(new Uint8Array([...seed, ...pub]));
    const jwt = await signJwt(secret, { kid: 'k' }, { sub: 'k' });
    const [h, p, s] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(atob(h.replace(/-/g, '+').replace(/_/g, '/'))).alg).toBe('EdDSA');
    expect(
      await crypto.subtle.verify(
        'Ed25519',
        pair.publicKey,
        fromBase64(s),
        new TextEncoder().encode(`${h}.${p}`),
      ),
    ).toBe(true);
    expect(toBase64Url(new Uint8Array([251, 255]))).toBe('-_8');
  });
});

describe('coinbase adapter', () => {
  let S: Record<string, string> = {};
  beforeAll(async () => {
    const { pkcs8Pem } = await ecKey();
    S = { COINBASE_API_KEY: 'organizations/demo/apiKeys/key1', COINBASE_API_SECRET: pkcs8Pem };
  });
  function routes(over: Record<string, unknown> = {}) {
    return {
      [`GET ${H}/user`]: { json: fixture('coinbase', 'user.json') },
      [`GET ${H}/accounts`]: (call: FakeCall) => ({
        json: call.url.searchParams.get('starting_after')
          ? fixture('coinbase', 'accounts_page2.json')
          : fixture('coinbase', 'accounts_page1.json'),
      }),
      [`GET ${H}/prices/BTC-USD/spot`]: { json: fixture('coinbase', 'spot_btc.json') },
      [`GET ${H}/prices/ETH-USD/spot`]: { json: fixture('coinbase', 'spot_eth.json') },
      [`GET ${H}/accounts/wallet-usd/transactions`]: ledgerPage([]),
      [`GET ${H}/accounts/wallet-btc/buys`]: { json: fixture('coinbase', 'buys_btc.json') },
      [`GET ${H}/accounts/wallet-btc/sells`]: { json: fixture('coinbase', 'sells_btc.json') },
      [`GET ${H}/accounts/wallet-btc/transactions`]: {
        json: fixture('coinbase', 'transactions_btc.json'),
      },
      [`GET ${H}/accounts/wallet-eth/buys`]: { json: fixture('coinbase', 'empty_list.json') },
      [`GET ${H}/accounts/wallet-eth/sells`]: { json: fixture('coinbase', 'empty_list.json') },
      [`GET ${H}/accounts/wallet-eth/transactions`]: {
        json: fixture('coinbase', 'transactions_eth.json'),
      },
      [`GET ${H}/accounts/wallet-doge/buys`]: { json: fixture('coinbase', 'empty_list.json') },
      [`GET ${H}/accounts/wallet-doge/sells`]: { json: fixture('coinbase', 'empty_list.json') },
      [`GET ${H}/accounts/wallet-doge/transactions`]: {
        json: fixture('coinbase', 'empty_list.json'),
      },
      ...over,
    };
  }

  it.each([
    { amount: '0', base: 'BTC', currency: 'USD' },
    { amount: '5000', base: 'ETH', currency: 'USD' },
    { amount: '5000', base: 'BTC', currency: 'EUR' },
  ])('marks unusable spot prices as incomplete (%j)', async (data) => {
    const fetch = fakeFetch(routes({ [`GET ${H}/prices/BTC-USD/spot`]: { json: { data } } }));
    const r = await coinbaseAdapter.sync(makeCtx(S, fetch), makeConnection('coinbase'));
    expect(r.holdingsSnapshots?.[0]?.status).toBe('partial');
  });

  it('combines separate wallets for one coin and rounds the total once', async () => {
    const fetch = fakeFetch(
      routes({
        [`GET ${H}/accounts`]: ledgerPage([
          { id: 'wallet-btc', currency: 'BTC', balance: { amount: '0.01', currency: 'BTC' } },
          { id: 'vault', currency: 'BTC', balance: { amount: '0.01', currency: 'BTC' } },
        ]),
        [`GET ${H}/accounts/vault/buys`]: ledgerPage([]),
        [`GET ${H}/accounts/vault/sells`]: ledgerPage([]),
        [`GET ${H}/accounts/vault/transactions`]: ledgerPage([]),
      }),
    );
    const r = await coinbaseAdapter.sync(makeCtx(S, fetch), makeConnection('coinbase'));
    expect(r.holdings).toMatchObject([{ symbol: 'BTC', quantity: '0.02' }]);
    expect(r.accounts[0]?.balance).toBe(136001);
    expect(fetch.calls.filter((c) => c.url.pathname.endsWith('/spot'))).toHaveLength(1);
  });

  it('includes converted foreign cash in the native balance', async () => {
    const fetch = fakeFetch(
      routes({
        [`GET ${H}/accounts`]: ledgerPage([
          {
            id: 'wallet-eur',
            type: 'fiat',
            currency: 'EUR',
            balance: { amount: '25', currency: 'EUR' },
          },
        ]),
        [`GET ${H}/prices/EUR-USD/spot`]: {
          json: { data: { amount: '1.08', base: 'EUR', currency: 'USD' } },
        },
        [`GET ${H}/accounts/wallet-eur/transactions`]: ledgerPage([]),
      }),
    );
    const r = await coinbaseAdapter.sync(makeCtx(S, fetch), makeConnection('coinbase'));
    expect(r.accounts[0]?.balance).toBe(2700);
    expect(r.holdings).toEqual([]);
  });

  it('sends a bearer JWT whose uri names the method and path', async () => {
    const fetch = fakeFetch(routes());
    await coinbaseAdapter.sync(makeCtx(S, fetch), makeConnection('coinbase'));
    const auth = fetch.calls[0]?.headers.Authorization ?? '';
    const payload = JSON.parse(
      atob(auth.replace('Bearer ', '').split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')),
    );
    expect(payload).toMatchObject({
      iss: 'cdp',
      sub: 'organizations/demo/apiKeys/key1',
      uri: 'GET api.coinbase.com/v2/user',
    });
    expect(payload.exp - payload.nbf).toBe(120);
  });

  it('builds one crypto account with a holding per funded coin wallet (paged) and USD cash', async () => {
    const result = await coinbaseAdapter.sync(
      makeCtx(S, fakeFetch(routes())),
      makeConnection('coinbase'),
    );
    await expectSyncShape(result);
    expect(result.holdings.map((h) => [h.symbol, h.quantity, h.price, h.exchange])).toEqual([
      ['BTC', '0.05', '68000.5', 'CRYPTO'],
      ['ETH', '1.2', '2450.25', 'CRYPTO'],
    ]);
    // 0.05 x 68000.50 = 3400.025 -> 3400.03 (half up), 1.2 x 2450.25 = 2940.30, cash 125.40.
    expect(result.accounts).toHaveLength(1);
    expect(result.accounts[0]).toMatchObject({
      type: 'crypto',
      currency: 'USD',
      balance: 340_003 + 294_030 + 12_540,
    });
  });

  it('signs history: buys out including fee, sells in net of fee, rewards as income', async () => {
    const { activities } = await coinbaseAdapter.sync(
      makeCtx(S, fakeFetch(routes())),
      makeConnection('coinbase'),
    );
    const byId = new Map(activities.map((a) => [a.externalId, a]));
    expect(byId.get('buy-1')).toMatchObject({
      type: 'buy',
      amount: -123_650,
      fees: 3_650,
      quantity: '0.02',
      symbol: 'BTC',
    });
    expect(byId.get('sell-1')).toMatchObject({ type: 'sell', amount: 88_000, quantity: '0.01' });
    expect(byId.get('tx-stake-1')).toMatchObject({
      type: 'dividend',
      amount: 1_029,
      symbol: 'ETH',
    });
    expect(byId.get('tx-send-1')).toMatchObject({ type: 'transfer_in', amount: 0 });
    expect(byId.get('tx-send-2')).toMatchObject({ type: 'transfer_in' });
    expect(byId.has('tx-buy-1')).toBe(false); // buys come from the buys endpoint, not twice
  });

  it('uses paginated base-wallet fills with exact costs even when the asset is fully sold', async () => {
    const buy = ledgerFill('advanced-buy', '25');
    const sale = ledgerFill('advanced-sell', '-25', 'second-order');
    const sell = {
      ...sale,
      created_at: '2026-05-02T10:00:00Z',
      advanced_trade_fill: {
        ...sale.advanced_trade_fill,
        order_side: 'SELL',
        fill_price: '0.21',
      },
    };
    const txPath = '/v2/accounts/wallet-doge/transactions';
    const withFills = routes({
      [`GET api.coinbase.com${txPath}`]: (call: FakeCall) =>
        call.url.searchParams.has('starting_after')
          ? ledgerPage([buy, sell])
          : ledgerPage([buy], `${txPath}?starting_after=advanced-buy`),
    });
    const { first, store } = await expectRepeatSyncIsQuiet(coinbaseAdapter, () =>
      makeCtx(S, fakeFetch(withFills)),
    );
    expect(first.holdings.some(({ symbol }) => symbol === 'DOGE')).toBe(false);
    const doge = store.securities.find(({ symbol }) => symbol === 'DOGE');
    expect(doge).toMatchObject({ type: 'crypto', exchange: 'CRYPTO' });
    const activities = store.activities.filter((row) => row.securityId === doge?.id);
    expect(activities).toMatchObject([
      { type: 'buy', quantity: '25', price: '0.155', fees: 10, amount: -398, date: '2026-05-01' },
      { type: 'sell', quantity: '25', price: '0.21', fees: 10, amount: 515, date: '2026-05-02' },
    ]);
    expect(resultsFromActivities(activities).realized).toMatchObject([
      { costBasis: 398, proceeds: 515, gain: 117, currency: 'USD' },
    ]);
  });

  it('skips incomplete, non-native, quote-side and inconsistent Advanced Trade rows', async () => {
    const quoted = ledgerFill('quote-leg', '10', 'quote-order', 'BTC-DOGE');
    const example = ledgerFill('other-fill', '10');
    const r = await coinbaseAdapter.sync(
      makeCtx(
        S,
        fakeFetch(
          routes({
            [`GET ${H}/accounts/wallet-doge/transactions`]: ledgerPage([
              quoted,
              ledgerFill('different-currency', '10', 'euro-order', 'DOGE-EUR'),
              { ...example, id: 'pending-fill', status: 'pending' },
              {
                ...example,
                id: 'invalid-commission',
                advanced_trade_fill: { ...example.advanced_trade_fill, commission: 'unavailable' },
              },
              {
                ...example,
                id: 'inconsistent-fill',
                advanced_trade_fill: { ...example.advanced_trade_fill, order_side: 'SELL' },
              },
              { ...example, id: 'conversion', type: 'trade' },
            ]),
          }),
        ),
      ),
      makeConnection('coinbase'),
    );
    expect(r.activities.some(({ symbol }) => symbol === 'DOGE')).toBe(false);
  });

  it.each(['retail', 'fill', 'both'] as const)(
    'reconciles a shared order ID when %s appeared first',
    async (first) => {
      const order = {
        id: 'advanced-order',
        created_at: '2026-05-01T10:00:00Z',
        status: 'completed',
        amount: { amount: '50', currency: 'DOGE' },
        total: { amount: '7.95', currency: 'USD' },
      };
      const fill = ledgerFill('first-fill', '25');
      const next = ledgerFill('second-fill', '25');
      const connection = makeConnection('coinbase');
      const sync = (orders: readonly unknown[], txs: readonly unknown[]) =>
        coinbaseAdapter.sync(
          makeCtx(
            S,
            fakeFetch(
              routes({
                [`GET ${H}/accounts/wallet-doge/buys`]: ledgerPage(orders),
                [`GET ${H}/accounts/wallet-doge/transactions`]: ledgerPage(txs),
              }),
            ),
          ),
          connection,
        );
      const store = new MemoryStore();
      const expected =
        first === 'fill'
          ? ['coinbase_fill:advanced-order:first-fill', 'coinbase_fill:advanced-order:second-fill']
          : ['advanced-order'];

      store.apply(
        connection,
        await sync(first === 'fill' ? [] : [order], first === 'retail' ? [] : [fill]),
      );
      // With a prior retail order, a later page may stop returning the order itself.
      const later = await sync(first === 'retail' ? [] : [order], [fill, next]);
      store.apply(connection, later);
      store.apply(connection, later);
      expect(
        store.activities
          .map(({ externalId }) => externalId)
          .filter((id) => id?.includes('advanced-order')),
      ).toEqual(expected);
    },
  );

  it('records signed conversion legs, quote-only fills and native values of other quotes exactly once', async () => {
    const leg = (id: string, symbol: string, amount: string) => ({
      id,
      type: 'trade',
      status: 'completed',
      created_at: '2026-06-14T00:00:00Z',
      amount: { amount, currency: symbol },
      native_amount: { amount: '40', currency: 'USD' },
      trade: { id: 'conversion', fee: { amount: '0.25', currency: 'USD' } },
    });
    const quote = {
      ...ledgerFill('quote-only', '-15.5', 'q'),
      amount: { amount: '-15.5', currency: 'USD' },
    };
    const other = ledgerFill('other', '25', 'eur', 'DOGE-EUR');
    const pages = routes({
      [`GET ${H}/accounts/wallet-btc/transactions`]: ledgerPage([leg('out', 'BTC', '-0.001')]),
      [`GET ${H}/accounts/wallet-eth/transactions`]: ledgerPage([leg('in', 'ETH', '0.02')]),
      [`GET ${H}/accounts/wallet-usd/transactions`]: ledgerPage([quote]),
      [`GET ${H}/accounts/wallet-doge/transactions`]: ledgerPage([
        {
          ...other,
          native_amount: { amount: '7.75', currency: 'USD' },
          advanced_trade_fill: { ...other.advanced_trade_fill, order_side: 'BUY' },
        },
      ]),
    });
    const { store } = await expectRepeatSyncIsQuiet(coinbaseAdapter, () =>
      makeCtx(S, fakeFetch(pages)),
    );
    const byId = new Map(store.activities.map((a) => [a.externalId, a]));
    expect(byId.get('coinbase_conversion:conversion:out')).toMatchObject({
      type: 'sell',
      amount: 3975,
      fees: 25,
    });
    expect(byId.get('coinbase_conversion:conversion:in')).toMatchObject({
      type: 'buy',
      amount: -4000,
      fees: 0,
    });
    expect(byId.get('coinbase_quote:q:quote-only')).toMatchObject({
      type: 'buy',
      quantity: '100',
      amount: -1560,
    });
    expect(byId.get('coinbase_fill:eur:other')).toMatchObject({
      type: 'buy',
      amount: -795,
      fees: 20,
    });
  });
  it('resumes the exact next ledger page without skipping older trades', async () => {
    const path = '/v2/accounts/wallet-doge/transactions';
    const seen: number[] = [];
    const mocks = routes({
      [`GET api.coinbase.com${path}`]: (call: FakeCall) => {
        const n = Number(call.url.searchParams.get('page') ?? 0);
        seen.push(n);
        return ledgerPage(
          [ledgerFill('row-' + n, '25')],
          n < 16 ? path + '?page=' + (n + 1) : null,
        );
      },
    });
    const ctx = makeCtx(S, fakeFetch(mocks)),
      c = makeConnection('coinbase');
    const a = await coinbaseAdapter.sync(ctx, c);
    expect(JSON.parse(a.nextCursor!).coinbase.path).toBe(path);
    const b = await coinbaseAdapter.sync(ctx, { ...c, syncCursor: a.nextCursor });
    expect(seen).toEqual(Array.from({ length: 17 }, (_, i) => i));
    expect(b.activities.at(-1)?.externalId).toContain('row-16');
  });
  it('derives lots from buys, sells and transfers, matching the held quantity, and stays quiet on repeat', async () => {
    const { store } = await expectRepeatSyncIsQuiet(coinbaseAdapter, () =>
      makeCtx(S, fakeFetch(routes())),
    );
    const lotsOf = (sym: string) => {
      const sec = store.securities.find((x) => x.symbol === sym);
      const holding = store.holdings.find((h) => h.securityId === sec?.id);
      return store.taxLots.filter((l) => l.holdingId === holding?.id);
    };
    const btc = lotsOf('BTC');
    expect(btc.reduce((n, l) => n + Math.round(Number(l.quantity) * 1e8), 0)).toBe(5_000_000); // 0.05 BTC held
    expect(btc.every((l) => l.source === 'derived')).toBe(true);
    expect(btc[btc.length - 1]?.acquiredOn).toBe('2026-02-01');
    const eth = lotsOf('ETH');
    // 1.1958 received on 2026-02-20 at about 2449.45 plus the 0.0042 staking reward; together the 1.2 held.
    expect(eth.reduce((n, l) => n + Math.round(Number(l.quantity) * 1e8), 0)).toBe(120_000_000);
    expect(eth.map((l) => l.acquiredOn)).toEqual(['2026-02-20', '2026-03-01']);
    expect(eth.reduce((n, l) => n + l.costBasis, 0)).toBeGreaterThan(290_000);
  });

  it('asks for repair when the key is rejected', async () => {
    const s = S;
    await expectRepairOnExpiredToken(coinbaseAdapter, () =>
      makeCtx(
        s,
        fakeFetch({
          [`GET ${H}/user`]: { status: 401, json: fixture('coinbase', 'error_unauthorized.json') },
        }),
      ),
    );
  });
  it.each([
    [{ data: [], pagination: { next_uri: null } }, 'complete'],
    [{ data: [] }, 'partial'],
    [{ data: [], pagination: { next_uri: '/v2/accounts?limit=100' } }, 'partial'],
  ])('requires an explicit terminal wallet page: %j', async (page, status) => {
    const result = await coinbaseAdapter.sync(
      makeCtx(
        S,
        fakeFetch(
          routes({
            [`GET ${H}/accounts`]: { json: page },
          }),
        ),
      ),
      makeConnection('coinbase'),
    );
    expect(result.holdings).toEqual([]);
    expect(result.holdingsSnapshots?.[0]?.status).toBe(status);
  });
  it('does not certify a wallet inventory truncated at the pagination cap', async () => {
    const result = await coinbaseAdapter.sync(
      makeCtx(
        S,
        fakeFetch(
          routes({
            [`GET ${H}/accounts`]: (_call: FakeCall, n: number) => ({
              json: {
                data: [],
                pagination: { next_uri: `/v2/accounts?page=${n + 1}` },
              },
            }),
          }),
        ),
      ),
      makeConnection('coinbase'),
    );
    expect(result.holdingsSnapshots?.[0]?.status).toBe('partial');
  });
  it('certifies only after all wallet pages and keeps history coverage separate', async () => {
    const result = await coinbaseAdapter.sync(
      makeCtx(S, fakeFetch(routes())),
      makeConnection('coinbase'),
    );
    expect(result.holdingsSnapshots?.[0]?.status).toBe('complete');
    expect(result.holdings).toHaveLength(2);
  });
});
