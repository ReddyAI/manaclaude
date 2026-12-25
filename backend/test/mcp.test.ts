import { beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addAccount, addTxn, allTxns, db, freshDb } from './helpers';
import { insertStatement } from '../src/db/table';
import { balanceSnapshotsTable, passesTable, tagsTable } from '../src/db/tables';
import { updateSettings } from '../src/services/settings';
import { BASE, client } from './worker';

beforeEach(freshDb);

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Walks the same OAuth flow Claude and Perplexity use: DCR, consent page, PKCE token exchange. */
async function getAccessToken(raw: ReturnType<typeof client>['raw'], scope = 'read write') {
  const meta = await raw('/.well-known/oauth-authorization-server');
  expect(meta.status).toBe(200);
  const as = (await meta.json()) as {
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint: string;
  };
  const prm = await raw('/.well-known/oauth-protected-resource/mcp');
  expect(prm.status).toBe(200);
  expect(((await prm.json()) as { resource: string }).resource).toBe(`${BASE}/mcp`);

  const reg = await raw(as.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test Assistant',
      redirect_uris: ['https://assistant.example/callback'],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  expect(reg.status).toBe(201);
  const { client_id } = (await reg.json()) as { client_id: string };

  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  const params = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: 'https://assistant.example/callback',
    scope,
    state: 'xyz',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${BASE}/mcp`,
  });
  const authUrl = `${as.authorization_endpoint}?${params}`;
  const page = await raw(authUrl);
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain('Connect Test Assistant to Passbook');
  const handle = html.match(/name="handle" value="([^"]+)"/)![1]!;
  const cookie = (page.headers.get('set-cookie') ?? '').split(';')[0]!;

  const submit = (password: string) =>
    raw(authUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
      body: new URLSearchParams({ handle, password, action: 'approve' }).toString(),
      redirect: 'manual',
    });
  const wrong = await submit('nope');
  expect(wrong.status).toBe(401);
  const ok = await submit('test-owner-password');
  expect(ok.status).toBe(302);
  const location = new URL(ok.headers.get('location')!);
  expect(location.origin + location.pathname).toBe('https://assistant.example/callback');
  expect(location.searchParams.get('state')).toBe('xyz');
  const code = location.searchParams.get('code')!;

  const tok = await raw(as.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://assistant.example/callback',
      client_id,
      code_verifier: verifier,
      resource: `${BASE}/mcp`,
    }).toString(),
  });
  expect(tok.status).toBe(200);
  return ((await tok.json()) as { access_token: string }).access_token;
}

async function connect(raw: ReturnType<typeof client>['raw'], token: string) {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (url, init) => raw(String(url), init as RequestInit),
  });
  const mcp = new Client({ name: 'test-client', version: '1.0.0' });
  await mcp.connect(transport);
  return mcp;
}

function json(res: unknown): Record<string, unknown> {
  const content = (res as { content: { type: string; text: string }[] }).content;
  return JSON.parse(content[0]!.text) as Record<string, unknown>;
}

describe('MCP server at /mcp', () => {
  it('returns a local 400 for an unregistered redirect or unsupported scope', async () => {
    const { raw, api } = client();
    const { body } = await api<{ clientId: string }>('POST', '/v1/mcp/clients', {
      name: 'Example',
      redirectUris: ['https://assistant.example/callback'],
    });
    for (const [path, scope] of [
      ['other', 'read'],
      ['callback', 'unrecognized'],
    ] as const) {
      const params = new URLSearchParams({
        client_id: body.clientId,
        response_type: 'code',
        redirect_uri: 'https://assistant.example/' + path,
        scope,
        code_challenge: 'a'.repeat(43),
        code_challenge_method: 'S256',
      });
      const res = await raw('/authorize?' + params);
      expect(res.status).toBe(400);
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.text()).not.toContain(body.clientId);
    }
  });

  it('keeps mixed currency budgets separate and reports missing rates in net worth', async () => {
    const cash = await addAccount({ type: 'cash', currency: 'INR', balance: 7000 });
    const bank = await addAccount({ type: 'checking', currency: 'USD', balance: 1900 });
    await addTxn(cash, { amount: -1500, categoryId: 'cat_gifts', date: '2026-10-11' });
    await db
      .prepare(
        "INSERT INTO budgets(id,category_id,month,amount,currency) VALUES ('one','cat_dining','2026-10',2000,'USD'),('two','cat_gifts','2026-10',4000,'INR')",
      )
      .run();
    await db
      .prepare(
        "INSERT INTO balance_snapshots(account_id,date,balance,currency) VALUES (?,'2026-10-11',7000,'INR')",
      )
      .bind(cash.id)
      .run();
    const { raw } = client();
    const mcp = await connect(raw, await getAccessToken(raw));
    const budgets = json(
      await mcp.callTool({ name: 'budget_status', arguments: { month: '2026-10' } }),
    );
    expect(budgets.budgets).toContainEqual(
      expect.objectContaining({
        categoryId: 'cat_gifts',
        spent: expect.objectContaining({ currency: 'INR', minor: 1500 }),
        left: expect.objectContaining({ currency: 'INR', minor: 2500 }),
      }),
    );
    const worth = json(
      await mcp.callTool({ name: 'net_worth_history', arguments: { currency: 'USD' } }),
    );
    expect(worth).toMatchObject({
      current: { minor: 1900 },
      accountsWithoutRate: [cash.id],
      history: [{ date: '2026-10-11', netWorth: null, accountsWithoutRate: [cash.id] }],
    });

    // Gift cards are part of it only where the setting counts them.
    for (const [id, currency] of [
      ['pass_books', 'USD'],
      ['pass_francs', 'CHF'],
    ] as const)
      await insertStatement(db, passesTable, {
        id,
        kind: 'gift_card',
        name: 'Invented card',
        merchant: null,
        currency,
        startingBalance: 2_500,
        entries: [],
        code: null,
        codeFormat: 'none',
        expiresOn: null,
        notes: null,
        archived: false,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      }).run();
    await insertStatement(db, balanceSnapshotsTable, {
      accountId: bank.id,
      date: '2026-10-12',
      balance: 1_000,
      currency: 'USD',
    }).run();
    const ask = async () =>
      json(await mcp.callTool({ name: 'net_worth_history', arguments: { currency: 'USD' } }));
    expect(await ask()).toMatchObject({ current: { minor: 1900 }, giftCardsCounted: false });
    await updateSettings(db, { giftCardsInNetWorth: true });
    expect(await ask()).toMatchObject({
      current: { minor: 1900 + 2_500 },
      giftCardsCounted: true,
      accountsWithoutRate: [cash.id, 'gift_cards_CHF'],
      history: [
        { netWorth: null, accountsWithoutRate: [cash.id, 'gift_cards_CHF'] },
        { netWorth: { minor: 1_000 + 2_500 }, accountsWithoutRate: ['gift_cards_CHF'] },
      ],
    });
    await mcp.close();
  });
  it('rejects requests without a token and advertises where to get one', async () => {
    const { raw } = client();
    const res = await raw('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('resource_metadata');
  });

  it('lists read tools only while write tools are off (the default)', async () => {
    const { raw } = client();
    const token = await getAccessToken(raw);
    const mcp = await connect(raw, token);
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'budget_status',
        'holdings_with_lots',
        'list_accounts',
        'list_recurring',
        'recurring_forecast',
        'spending_plan',
        'net_worth_history',
        'search_receipts',
        'search_transactions',
        'spending_summary',
        'search_items',
        'investment_activity',
        'shared_costs',
        'savings_goals',
        'gift_cards',
        'cards_and_loans',
      ].sort(),
    );
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    await mcp.close();
  });

  it('forecasts bills around the next income day with separate currencies and no hidden accounts', async () => {
    const { raw, api } = client();
    const hidden = await addAccount({ type: 'checking', hidden: true });
    const schedule = async (
      id: string,
      nextDueDate: string | null,
      expectedAmount: number,
      patch: Record<string, unknown> = {},
    ) => {
      const res = await api('POST', '/v1/recurring', {
        id,
        name: id,
        kind: expectedAmount > 0 ? 'income' : 'bill',
        frequency: 'monthly',
        expectedAmount,
        currency: 'USD',
        accountId: null,
        categoryId: null,
        nextDueDate,
        isVariable: false,
        ...patch,
      });
      expect(res.status).toBe(201);
    };
    await schedule('weekly', '2028-01-31', -2500, { frequency: 'weekly', isVariable: true });
    await schedule('pay', '2028-02-07', 20000, { frequency: 'biweekly' });
    await schedule('plan', '2028-01-31', -1000, { kind: 'subscription' });
    await schedule('unscheduled', null, -500, { kind: 'subscription', frequency: 'annual' });
    await schedule('old', '2027-12-01', -1200);
    await schedule('foreign', '2028-02-01', -9100, { currency: 'INR' });
    await schedule('private', '2028-02-01', -9900, { accountId: hidden.id });
    await schedule('paused', '2028-02-01', -500);
    expect((await api('PATCH', '/v1/recurring/paused', { status: 'paused' })).status).toBe(200);
    expect((await api('PATCH', '/v1/recurring/plan', { decision: 'cancel' })).status).toBe(200);
    const mcp = await connect(raw, await getAccessToken(raw, 'read'));
    const forecast = (from: string, days: number) =>
      mcp.callTool({ name: 'recurring_forecast', arguments: { from, days } });
    const data = json(await forecast('2028-01-31', 30));
    expect(data).toMatchObject({
      through: '2028-02-29',
      totalOccurrences: 10,
      truncated: false,
      totals: [
        {
          currency: 'INR',
          nextIncome: null,
          dueBeforeIncome: null,
          billsAndSubscriptions: { minor: 9100 },
        },
        {
          currency: 'USD',
          nextIncome: '2028-02-07',
          income: { minor: 40000 },
          billsAndSubscriptions: { minor: 14500 },
          net: { minor: 25500 },
          dueBeforeIncome: { minor: 3500 },
          dueOnIncomeDay: { minor: 2500 },
          annualSubscriptions: { minor: 12500 },
          annualMarkedForCancellation: { minor: 12000 },
          variableOccurrences: 5,
          pastDueDates: 1,
          missingDueDates: 1,
        },
      ],
    });
    expect(data.occurrences).toContainEqual(
      expect.objectContaining({ id: 'plan', date: '2028-02-29' }),
    );
    expect(JSON.stringify(data)).not.toContain('private');
    expect(json(await forecast('2028-01-31', 61)).occurrences).toContainEqual(
      expect.objectContaining({ id: 'plan', date: '2028-03-31' }),
    );
    expect((await forecast('2027-02-29', 30)).isError).toBe(true);
    expect((await forecast('2028-01-31', 91)).isError).toBe(true);
    expect(
      json(await mcp.callTool({ name: 'spending_plan', arguments: { currency: 'usd' } })),
    ).toMatchObject({
      currency: 'USD',
      // None of these fall in the month the test runs in.
      income: { minor: 0 },
      remaining: null,
      savingsSet: false,
    });
    await mcp.close();
  });

  it('answers read tools from D1 with the money policies applied', async () => {
    const checking = await addAccount({
      type: 'checking',
      name: 'Everyday Checking',
      balance: 250_000,
    });
    const card = await addAccount({ type: 'credit_card', name: 'Rewards Card', balance: 20_000 });
    await addTxn(card, {
      date: '2026-10-03',
      amount: -20_000,
      rawName: 'OUTFITTERS',
      categoryId: 'cat_shopping',
    });
    await addTxn(checking, { date: '2026-10-25', amount: -20_000, rawName: 'CARD PAYMENT' });
    await addTxn(card, { date: '2026-10-25', amount: 20_000, rawName: 'PAYMENT - THANK YOU' });
    await client().api('POST', '/v1/transfer-links/run');
    const { raw } = client();
    const mcp = await connect(raw, await getAccessToken(raw));
    const accounts = json(await mcp.callTool({ name: 'list_accounts', arguments: {} }));
    expect((accounts.accounts as { name: string }[]).map((a) => a.name)).toEqual([
      'Everyday Checking',
      'Rewards Card',
    ]);
    const summary = json(
      await mcp.callTool({
        name: 'spending_summary',
        arguments: { from: '2026-10-01', to: '2026-10-31', currency: 'USD' },
      }),
    );
    expect(summary.spending).toEqual({ minor: 20_000, currency: 'USD', formatted: '$200.00' });
    const search = json(
      await mcp.callTool({ name: 'search_transactions', arguments: { query: 'payment' } }),
    );
    expect(
      (search.transactions as { linkedTransfer: boolean }[]).every((t) => t.linkedTransfer),
    ).toBe(true);
    await mcp.close();
  });

  it('looks things up the way the Ask page does, for a read-only connection too', async () => {
    const card = await addAccount({ type: 'credit_card', name: 'Rewards Card' });
    await insertStatement(db, tagsTable, { id: 'tag_person_ana', name: 'Ana', color: 'c1' }).run();
    const theirs = {
      date: '2026-10-02',
      rawName: 'TRADER JO',
      name: 'Trader Jo',
      amount: -2_500,
      splitParentId: 'p',
    };
    await addTxn(card, { ...theirs, id: 'p', amount: -5_000, splitParentId: null });
    await db.prepare("UPDATE transactions SET is_split_parent = 1 WHERE id = 'p'").run();
    await addTxn(card, { ...theirs, id: 'mine' });
    await addTxn(card, { ...theirs, id: 'hers', kind: 'transfer', tagIds: ['tag_person_ana'] });
    const now = '2026-10-01T00:00:00.000Z';
    await insertStatement(db, passesTable, {
      id: 'p1',
      kind: 'gift_card',
      name: 'Bookshop',
      merchant: null,
      code: '1234567890',
      codeFormat: 'code128',
      startingBalance: 4_000,
      currency: 'USD',
      entries: [],
      expiresOn: null,
      notes: null,
      archived: false,
      createdAt: now,
      updatedAt: now,
    }).run();
    const { raw } = client();
    const mcp = await connect(raw, await getAccessToken(raw, 'read'));
    const text = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await mcp.callTool({ name, arguments: args });
      expect(res.isError).toBeFalsy();
      return (res.content as { text: string }[])[0]!.text;
    };
    expect(await text('shared_costs')).toBe('Shared costs\nAna owes them $25.00');
    expect(await text('shared_costs', { person: 'ana' })).toContain('Trader Jo, $50.00 in all');
    expect(await text('shared_costs', { person: 'Bo' })).toContain('nobody called "Bo"');
    const cards = await text('gift_cards');
    expect(cards).toContain('Bookshop (gift card), $40.00 left');
    expect(cards).not.toContain('1234567890');
    expect(await text('savings_goals')).toBe('Goals\nNo goals yet.');
    expect(await text('search_items', { query: 'milk' })).toContain('None found.');
    expect(await text('investment_activity', { from: '2026-01-01', to: '2026-06-30' })).toBe(
      'Trades and dividends, Jan 1 to Jun 30, 2026\nNone found.',
    );
    await mcp.close();
  });

  it('distinguishes unknown account balances from confirmed zero balances', async () => {
    const { api, raw } = client();
    const created = await api('POST', '/v1/accounts/manual', {
      idempotencyKey: 'mcp-unknown',
      name: 'Imported history',
      type: 'checking',
      currency: 'INR',
      currentBalance: null,
    });
    expect(created.status).toBe(201);
    const zero = await addAccount({ type: 'checking', name: 'Zero balance', balance: 0 });
    const hidden = await addAccount({ type: 'checking', hidden: true });
    const mcp = await connect(raw, await getAccessToken(raw));
    const list = async (includeHidden?: boolean) =>
      json(await mcp.callTool({ name: 'list_accounts', arguments: { includeHidden } })).accounts;
    expect(await list()).toEqual([
      expect.objectContaining({
        name: 'Imported history',
        currency: 'INR',
        balance: null,
        balanceAsOf: null,
      }),
      expect.objectContaining({
        id: zero.id,
        currency: 'USD',
        balance: { minor: 0, currency: 'USD', formatted: '$0.00' },
        balanceAsOf: zero.balanceAsOf,
      }),
    ]);
    expect(await list(true)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: hidden.id })]),
    );
    await mcp.close();
  });

  it('exposes write tools only after they are turned on, and they change data', async () => {
    const checking = await addAccount({ type: 'checking' });
    const t = await addTxn(checking, { date: '2026-11-01', amount: -4_500, rawName: 'GREENLEAF' });
    await updateSettings(db, { mcpWriteToolsEnabled: true });
    const { raw } = client();
    const mcp = await connect(raw, await getAccessToken(raw));
    const names = (await mcp.listTools()).tools.map((x) => x.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'categorize_transaction',
        'add_cash_transaction',
        'tag_transaction',
        'link_transfer',
      ]),
    );
    await mcp.callTool({
      name: 'categorize_transaction',
      arguments: { transactionId: t.id, categoryId: 'cat_gifts' },
    });
    await mcp.callTool({ name: 'tag_transaction', arguments: { transactionId: t.id, tag: 'Tax' } });
    const cash = json(
      await mcp.callTool({
        name: 'add_cash_transaction',
        arguments: { amount: -800, currency: 'USD', name: 'Parking', idempotencyKey: 'parking' },
      }),
    );
    expect(cash.amount).toMatchObject({ minor: -800 });
    const again = json(
      await mcp.callTool({
        name: 'add_cash_transaction',
        arguments: { amount: -800, currency: 'USD', name: 'Parking', idempotencyKey: 'parking' },
      }),
    );
    expect(again).toEqual(cash);
    expect((await allTxns()).filter((t) => t.name === 'Parking')).toHaveLength(1);
    const txns = await allTxns();
    expect(txns.find((x) => x.id === t.id)).toMatchObject({
      categoryId: 'cat_gifts',
      tagIds: ['tag_tax'],
    });
    expect(txns.find((x) => x.id === t.id)?.userEditedFields).toEqual(
      expect.arrayContaining(['categoryId', 'tagIds']),
    );
    await mcp.close();
  });

  it('a read-only grant never sees write tools, even with the setting on', async () => {
    await updateSettings(db, { mcpWriteToolsEnabled: true });
    const { raw } = client();
    const mcp = await connect(raw, await getAccessToken(raw, 'read'));
    const names = (await mcp.listTools()).tools.map((x) => x.name);
    expect(names).not.toContain('categorize_transaction');
    await mcp.close();
  });

  it('can create a confidential client for assistants that need a client ID and secret', async () => {
    const res = await client().api<{ clientId: string; clientSecret: string }>(
      'POST',
      '/v1/mcp/clients',
      {
        name: 'Perplexity',
        redirectUris: ['https://assistant.example/callback'],
      },
    );
    expect(res.status).toBe(201);
    expect(res.body.clientId).toBeTruthy();
    expect(res.body.clientSecret).toBeTruthy();
    expect(
      (await client().api('POST', '/v1/mcp/clients', { name: 'x', redirectUris: [] })).status,
    ).toBe(400);
  });

  it('lists connected assistants and removes one with its grants', async () => {
    const { raw, api } = client();
    type Listed = {
      clients: {
        clientId: string;
        name: string | null;
        redirectHosts: string[];
        registeredAt: string | null;
        connected: boolean;
        connectedAt: string | null;
        scopes: string[];
      }[];
    };
    // Other tests' assistants stay in the test KV: look only at the one this test adds.
    const earlier = (await api<Listed>('GET', '/v1/mcp/clients')).body.clients.map(
      (c) => c.clientId,
    );
    await getAccessToken(raw);
    const before = await api<Listed>('GET', '/v1/mcp/clients');
    expect(before.status).toBe(200);
    before.body.clients = before.body.clients.filter((c) => !earlier.includes(c.clientId));
    expect(before.body.clients).toHaveLength(1);
    const [assistant] = before.body.clients;
    expect(assistant).toMatchObject({ connected: true, scopes: ['read', 'write'] });
    expect(assistant!.registeredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(assistant!.connectedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(assistant!.redirectHosts.length).toBeGreaterThan(0);

    const removed = await api('DELETE', `/v1/mcp/clients/${assistant!.clientId}`);
    expect(removed.body).toEqual({ deleted: true });
    const after = (await api<Listed>('GET', '/v1/mcp/clients')).body.clients;
    expect(after.some((c) => c.clientId === assistant!.clientId)).toBe(false);
    expect((await api('DELETE', `/v1/mcp/clients/${assistant!.clientId}`)).body).toEqual({
      deleted: false,
    });
  });
});

it('returns just the existing client ID on a registration retry and refuses unsafe redirects', async () => {
  const { api } = client();
  const input = {
    name: 'Assistant',
    redirectUris: ['https://assistant.example/callback'],
    idempotencyKey: 'assistant-1',
  };
  const path = '/v1/mcp/clients';
  const first = await api<{ clientId: string; clientSecret: string }>('POST', path, input);
  expect(first.status).toBe(201);
  expect(first.headers.get('cache-control')).toContain('no-store');
  expect(first.body.clientSecret).toBeTruthy();
  expect(await api('POST', path, input)).toMatchObject({
    status: 200,
    body: { clientId: first.body.clientId, clientSecret: null, replayed: true },
  });
  expect((await api('POST', path, { ...input, name: 'different' })).status).toBe(409);
  await api('DELETE', path + '/' + first.body.clientId);
  expect(await api('POST', path, input)).toMatchObject({
    status: 409,
    body: { error: 'client_missing' },
  });
  for (const uri of [
    'javascript:alert(1)',
    'http://assistant.example',
    'https://assistant.example/#token',
    'https://user@example.org',
  ]) {
    expect((await api('POST', path, { ...input, redirectUris: [uri] })).status).toBe(400);
  }
});
