import { beforeEach, describe, expect, it } from 'vitest';
import {
  BY_HEADER,
  RECORD_HEADER,
  SAID_HEADER,
  type Account,
  type Change,
  type ChangesResponse,
  type Connection,
  type ImportResponse,
  type Pass,
  type Transaction,
  type TwoStepOnResponse,
  type TwoStepSetup,
} from '@manaclaude/shared';
import sfAccounts from '../../connectors/fixtures/simplefin/accounts.json';
import { clearOldChanges, hasOldChanges, listChanges, noteNight } from '../src/changes/list';
import {
  actingAs,
  actorOf,
  isWrite,
  noteStatement,
  recordDb,
  UNRECORDED,
} from '../src/changes/record';
import { CHANGE_TRIGGERS, RECORDED } from '../src/changes/recorded';
import { meterDb } from '../src/db/meter';
import { insertStatement, snake, updateStatement } from '../src/db/table';
import { categoriesTable, connectionsTable, transactionsTable } from '../src/db/tables';
import { runCategorization } from '../src/ai/jobs/categorize';
import { stepAt, totpCode } from '../src/services/totp';
import { updateSettings } from '../src/services/settings';
import { saveCredentials } from '../src/sync/credentials';
import { syncConnection } from '../src/sync/run';
import { addAccount, addTxn as addAny, db, freshDb, testEnv } from './helpers';
import { fakeAi } from './fakes';
import { connect, getAccessToken } from './mcp-client';
import { client, TOKEN, upload } from './worker';

/** The record of changes: every change with its row, in one batch, and nothing secret in it. */

const env = { ...testEnv, CREDENTIALS_SECRET: 'an invented secret for the tests' };
const { api, raw } = client({}, env);

const addTxn = (account: Account, fields: Partial<Transaction> = {}) =>
  addAny(account, { date: '2026-12-01', amount: -100, ...fields });

const clear = () => db.prepare('DELETE FROM change_log').run();
beforeEach(async () => {
  await freshDb();
  await clear();
});

const all = async () => (await listChanges(db, {})).changes;
/** Oldest first, as "who what kind title". */
const told = async () =>
  (await all())
    .reverse()
    .map((c) => [c.who, c.byName, c.what, c.kind, c.title].filter((x) => x !== null).join(' '));
const only = async (kind: string): Promise<Change> => {
  const found = (await all()).filter((c) => c.kind === kind);
  expect(found.map((c) => c.what)).toHaveLength(1);
  return found[0]!;
};
const recorded = (who: Change['who'] = 'you', name?: string) =>
  recordDb(db, { who, name, request: 'req_1' });

describe('the triggers', () => {
  it('are the ones changes/recorded.ts makes', async () => {
    const { results } = await db
      .prepare(
        "SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND name LIKE 'change_log_%'",
      )
      .all<{ name: string; sql: string }>();
    const plain = (sql: string) => sql.replace(/\s+/g, ' ').trim();
    const there = new Map(results.map((t) => [t.name, plain(t.sql)]));
    const missing = CHANGE_TRIGGERS.filter((t) => there.get(t.name) !== plain(t.sql));
    // To correct it: a new migration with DROP TRIGGER IF EXISTS and this SQL for each.
    expect(missing.map((t) => `${t.sql};`).join('\n\n')).toBe('');
    expect(there.size).toBe(CHANGE_TRIGGERS.length);
  });

  it('know every column of the tables they are on', async () => {
    for (const { table, fields, noUpdates } of RECORDED) {
      if (noUpdates) continue;
      const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{
        name: string;
      }>();
      const known = [...Object.keys(fields).map(snake), 'id', 'created_at', 'updated_at'];
      const forgotten = results.map((c) => c.name).filter((c) => !known.includes(c));
      expect({ table, forgotten }).toEqual({ table, forgotten: [] });
    }
  });
});

describe('a change in the app', () => {
  it('is written down with what it was and what it became', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account, { amount: -1250, name: 'Greenleaf' });
    await clear();
    const res = await api('PATCH', `/v1/transactions/${txn.id}`, {
      name: 'Greenleaf Florist',
      excluded: true,
      tagIds: ['tag_tax'],
    });
    expect(res.status).toBe(200);
    expect(res.headers.get(RECORD_HEADER)).toBe('1');
    const change = await only('transaction');
    expect(change).toMatchObject({
      who: 'you',
      byName: null,
      what: 'changed',
      item: txn.id,
      title: 'Greenleaf Florist',
      detail: null,
    });
    expect(change.fields).toMatchObject({
      name: ['Greenleaf', 'Greenleaf Florist'],
      excluded: [false, true],
      tagIds: [[], ['tag_tax']],
    });
    expect(change.fields).not.toHaveProperty('amount');
    expect(change.fields).not.toHaveProperty('updatedAt');
    expect(Date.now() - Date.parse(change.at)).toBeLessThan(60_000);
  });

  it('ties together all that one action did, and only that', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account, { amount: -5000, name: 'Corner Market' });
    await clear();
    const split = await api('POST', `/v1/transactions/${txn.id}/split`, {
      idempotencyKey: 'one',
      lines: [
        { amount: -3000, categoryId: 'cat_groceries' },
        { amount: -2000, categoryId: 'cat_household' },
      ],
    });
    expect(split.status).toBe(201);
    await api('PATCH', `/v1/transactions/${txn.id}`, { notes: 'Later' });
    const changes = await all();
    expect(changes.map((c) => c.what)).toEqual(['changed', 'added', 'added', 'changed']);
    const [later, ...first] = changes;
    expect(new Set(first.map((c) => c.request)).size).toBe(1);
    expect(later!.request).not.toBe(first[0]!.request);
    expect(first[1]!.fields).toMatchObject({ splitParentId: [null, txn.id] });
  });

  it('is written down for each kind of thing', async () => {
    const goal = { name: 'Trip', kind: 'savings', targetAmount: 100, currency: 'USD' };
    await api('POST', '/v1/categories', {
      name: 'Kites',
      groupId: 'grp_lifestyle',
      kind: 'expense',
    });
    await api('PUT', '/v1/budgets', {
      categoryId: 'cat_groceries',
      month: '2026-12',
      amount: 40_000,
      currency: 'USD',
      rollover: false,
      flexType: null,
    });
    await api('POST', '/v1/rules', {
      name: 'Florist is a gift',
      conditions: [{ field: 'name', op: 'contains', value: 'florist' }],
      actions: [{ type: 'set_category', categoryId: 'cat_gifts' }],
    });
    await api('PUT', '/v1/tags/tag_person_sam', { name: 'Sam', color: 'c1' });
    await api('PATCH', '/v1/settings', { weekStartsOn: 1 });
    void goal;
    const kinds = (await all()).map((c) => `${c.what} ${c.kind}`).reverse();
    expect(kinds).toEqual([
      'added category',
      'added budget',
      'added rule',
      'added person',
      'changed settings',
    ]);
    const [settings, , rule, budget] = await all();
    expect(settings!.fields.weekStartsOn).toEqual([null, 1]);
    expect(budget!.title).toBe('Groceries 2026-12');
    expect(rule!.fields.actions).toEqual([
      null,
      [{ type: 'set_category', categoryId: 'cat_gifts' }],
    ]);
  });

  it('names a setting, not the whole of them', async () => {
    await updateSettings(db, { weekStartsOn: 1 });
    await clear();
    await api('PATCH', '/v1/settings', { moneyPolicies: { refunds: 'count_as_income' } });
    const { fields } = await only('settings');
    expect(Object.keys(fields)).toEqual(['moneyPolicies']);
    expect(fields.moneyPolicies![1]).toMatchObject({ refunds: 'count_as_income' });
  });

  it('has the currency beside every amount that changed, and only there', async () => {
    const cash = await addAccount({ type: 'cash', balance: 100 });
    const { id } = await addTxn(cash, { amount: -5000 });
    const at = "'2026-12-01T00:00:00.000Z'";
    await db.batch(
      [
        `budgets (id, category_id, month, amount, currency)
          VALUES ('x', 'cat_groceries', '2026-12', 1, 'USD')`,
        `goals (id, name, kind, target_amount, currency, color)
          VALUES ('x', 'Kite', 'save_up', 1, 'USD', 'c1')`,
        `recurring_items (id, name, kind, frequency, expected_amount, currency, status, detected_by)
          VALUES ('x', 'Kite club', 'bill', 'monthly', 1, 'USD', 'active', 'user')`,
        `passes (id, kind, name, currency, starting_balance, created_at, updated_at)
          VALUES ('x', 'gift_card', 'Kite shop', 'USD', 1, ${at}, ${at})`,
        `money_back (id, purchase_id, kind, status, amount, currency, matched_by, created_at, updated_at)
          VALUES ('x', '${id}', 'refund', 'expected', 1, 'USD', 'user', ${at}, ${at})`,
      ].map((row) => db.prepare(`INSERT INTO ${row}`)),
    );
    const fieldsAfter = async (table: string, set: string, of = 'x') => {
      await clear();
      await db.prepare(`UPDATE ${table} SET ${set} WHERE id = ?`).bind(of).run();
      return (await all())[0]!.fields;
    };
    for (const [table, field, of] of [
      ['budgets', 'amount'],
      ['goals', 'targetAmount'],
      ['recurring_items', 'expectedAmount'],
      ['passes', 'startingBalance'],
      ['money_back', 'amount'],
      ['accounts', 'balance', cash.id],
      ['transactions', 'amount', id],
    ] as const)
      expect({
        table,
        fields: await fieldsAfter(table, `${snake(field)} = 4200`, of),
      }).toEqual({
        table,
        fields: { [field]: [expect.any(Number), 4200], currency: ['USD', 'USD'] },
      });
    // Another field alone needs none.
    expect(await fieldsAfter('goals', "name = 'Kites'")).toEqual({ name: ['Kite', 'Kites'] });
    expect(await fieldsAfter('goals', "currency = 'INR'")).toEqual({ currency: ['USD', 'INR'] });
  });

  it('is there with its row or not at all', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account, { name: 'Before' });
    await clear();
    const mine = recorded();
    await expect(
      mine.batch([
        updateStatement(mine, transactionsTable, { id: txn.id }, { name: 'After' }),
        mine.prepare('INSERT INTO tags (id) VALUES (NULL)'),
      ]),
    ).rejects.toThrow();
    expect(await all()).toEqual([]);
    expect(await db.prepare('SELECT name FROM transactions').first('name')).toBe('Before');
  });

  it('writes nothing for a save that changes nothing, or only the order of a list', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account, { name: 'Same' });
    await clear();
    const mine = recorded();
    await updateStatement(mine, transactionsTable, { id: txn.id }, { name: 'Same' }).run();
    await updateStatement(mine, categoriesTable, { id: 'cat_groceries' }, { order: 99 }).run();
    expect(await all()).toEqual([]);
  });
});

describe('who made it', () => {
  it('is the assistant, with the sentence it was given', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account);
    await clear();
    const said = 'Rename it to Café Größe 🫖, please';
    const patch = (headers: Record<string, string>, name: string) =>
      raw(`/v1/transactions/${txn.id}`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ name }),
      });
    await patch(
      { [BY_HEADER]: 'assistant', [SAID_HEADER]: encodeURIComponent(said) },
      'Café Größe',
    );
    expect(await only('transaction')).toMatchObject({ who: 'assistant', detail: { said } });
    // Whatever else is in the headers is no reason to refuse a change.
    await patch({ [BY_HEADER]: 'somebody' }, 'Two');
    await patch({ [BY_HEADER]: 'assistant', [SAID_HEADER]: '%E0%A4%A' }, 'Three');
    expect((await all()).slice(0, 2).map((c) => [c.who, c.detail])).toEqual([
      ['assistant', null],
      ['you', null],
    ]);
    const asks = await raw('/v1/transactions', {
      method: 'OPTIONS',
      headers: { origin: 'https://app.example', 'access-control-request-method': 'PATCH' },
    });
    expect(asks.headers.get('access-control-allow-headers')).toContain(SAID_HEADER);
  });

  it('keeps no number or PIN of a card the assistant was told', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account);
    const asked = (method: string, path: string, said: string, body?: unknown) =>
      raw(path, {
        method,
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
          [BY_HEADER]: 'assistant',
          [SAID_HEADER]: encodeURIComponent(said),
        },
        body: JSON.stringify(body),
      });
    const card = {
      kind: 'gift_card',
      name: 'Target',
      merchant: 'Target',
      expiresOn: null,
      notes: null,
      currency: 'USD',
      startingBalance: 5000,
      entries: [],
      code: '6006491234567890',
      codeFormat: 'code128',
      archived: false,
    };
    const written = async () =>
      JSON.stringify(
        await db.batch([
          db.prepare('SELECT * FROM change_log'),
          // What stands ready for the next change goes into a backup as well.
          db.prepare('SELECT * FROM change_context'),
        ]),
      );
    // A new card, the same one changed, and the one it is taken away with.
    for (const [method, said, body] of [
      ['PUT', 'Add my $50 Target card, 6006491234567890 and then 48151623', card],
      ['PUT', 'My Target one is 6006 4912 3456 7890, four eight one five', { ...card, name: 'T' }],
      ['DELETE', 'Take away the 48151623 one', undefined],
    ] as const) {
      expect((await asked(method, '/v1/passes/pass_x', said, body)).ok).toBe(true);
      expect(await written()).not.toMatch(/48151623|6006.?4912|four eight/);
      expect((await all())[0]).toMatchObject({ who: 'assistant', kind: 'pass', detail: null });
    }
    // The same sentence can change something else as well.
    await clear();
    for (const [said, kept] of [
      ['Note the PIN 4815 of the card on it', null],
      ['It was paid with 6006 4912-3456 7890 for $50', 'It was paid with ••• for $50'],
    ]) {
      const res = await asked('PATCH', `/v1/transactions/${txn.id}`, said!, { name: said });
      expect(res.status).toBe(200);
      expect((await all())[0]!.detail).toEqual(kept === null ? null : { said: kept });
    }
  });

  it('is the connected app by its name, and letting it in is written down too', async () => {
    await updateSettings(db, { mcpWriteToolsEnabled: true });
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account);
    await clear();
    const mcp = await connect(raw, await getAccessToken(raw));
    await mcp.callTool({
      name: 'edit_transaction',
      arguments: { transactionId: txn.id, note: 'From afar' },
    });
    await mcp.close();
    expect(await told()).toEqual([
      'you added key Test Assistant',
      'app Test Assistant changed transaction TEST',
    ]);
  });

  it('is the device, once two-step sign-in is on, and every sign-in is there', async () => {
    let now = new Date('2026-12-27T15:00:00.000Z');
    const { api } = client({ now: () => now }, env);
    const shows = async (key: string) => {
      now = new Date(now.getTime() + 30_000);
      return totpCode(key, stepAt(now));
    };
    const { key } = (await api<TwoStepSetup>('POST', '/v1/two-step/setup')).body;
    const on = (
      await api<TwoStepOnResponse>('POST', '/v1/two-step/on', {
        code: await shows(key),
        deviceName: 'Pixel 9',
      })
    ).body;
    const enter = (code: string) =>
      api<{ token: string }>('POST', '/v1/two-step/connect', { code, deviceName: 'Old laptop' });
    expect((await enter('000000')).status).toBe(403);
    expect((await enter(await shows(key))).status).toBe(201);
    await api('PATCH', '/v1/settings', { weekStartsOn: 1 }, on.token);
    const laptop = on.status.devices.length
      ? ((await db
          .prepare("SELECT id FROM devices WHERE name = 'Old laptop'")
          .first('id')) as string)
      : '';
    await api('DELETE', `/v1/two-step/devices/${laptop}`, undefined, on.token);
    await api('POST', '/v1/two-step/backup-codes', { code: await shows(key) }, on.token);
    await api('POST', '/v1/two-step/off', { code: await shows(key) }, on.token);
    expect(await told()).toEqual([
      'you turned_on sign_in Pixel 9',
      'you refused sign_in Old laptop',
      'you signed_in sign_in Old laptop',
      'you Pixel 9 changed settings',
      'you Pixel 9 signed_out sign_in Old laptop',
      'you Pixel 9 new_codes sign_in',
      'you Pixel 9 turned_off sign_in',
    ]);
  });

  it('is nobody the backend knows, when the database itself was changed', async () => {
    await recorded().prepare("UPDATE tags SET name = 'x' WHERE id = 'tag_none'").run();
    await db.prepare("UPDATE change_context SET at = '2026-01-01T00:00:00.000Z'").run();
    await db.prepare("INSERT INTO tags (id, name, color) VALUES ('tag_plum', 'Plum', 'c1')").run();
    expect(await told()).toEqual(['outside added tag Plum']);
  });
});

describe('a run', () => {
  const connection: Connection = {
    id: 'conn_sf',
    connectorId: 'simplefin',
    institutionName: 'Demo Bank',
    status: 'healthy',
    lastSyncAt: null,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncCursor: null,
    accountIds: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
  const bank = (async () => Response.json(sfAccounts)) as unknown as typeof fetch;

  it('of a sync has one row with its counts, and one for each entry it changed', async () => {
    await insertStatement(db, connectionsTable, connection).run();
    await saveCredentials(env, 'conn_sf', {
      SIMPLEFIN_ACCESS_URL: 'https://demouser:demopass@bridge.example.invalid/simplefin',
    });
    await clear();
    const sync = () =>
      syncConnection({ ...env, DB: recorded() }, 'conn_sf', {
        fetch: bank,
        now: () => new Date('2026-11-05T12:00:00.000Z'),
        force: true,
      });
    const first = await sync();
    expect(first.outcome).toBe('ok');
    const run = await only('run');
    expect(run).toMatchObject({
      who: 'sync',
      byName: 'Demo Bank',
      what: 'ran',
      title: 'Demo Bank',
    });
    expect(run.detail!.counts).toMatchObject({
      accounts: first.summary!.accountsCreated,
      added: first.summary!.inserted,
    });
    expect(first.summary!.inserted).toBeGreaterThan(2);
    expect((await all()).filter((c) => c.what === 'added')).toEqual([]);
    // The next one finds an amount that the bank has corrected since.
    await db
      .prepare(
        "UPDATE transactions SET amount = amount - 100 WHERE id = (SELECT id FROM transactions WHERE source = 'connector' LIMIT 1)",
      )
      .run();
    await clear();
    await sync();
    const again = (await all()).filter((c) => c.kind === 'transaction' && c.fields.amount);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ who: 'sync', byName: 'Demo Bank', what: 'changed' });
    expect(again[0]!.request).toBe((await only('run')).request);
  });

  it('of an import has one row, and taking it back another', async () => {
    const account = await addAccount({ type: 'checking' });
    await clear();
    const ofx = `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261105<TRNAMT>-12.50<FITID>one<NAME>GREENLEAF</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261106<TRNAMT>-3.00<FITID>two<NAME>CORNER</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const saved = await api<ImportResponse>(
      'POST',
      '/v1/imports',
      upload({ accountId: account.id, commit: 'true' }, ofx, 'invented.ofx'),
    );
    const { importId, added } = saved.body.result!;
    expect(added).toBe(2);
    expect(await only('run')).toMatchObject({
      who: 'import',
      what: 'ran',
      title: 'invented.ofx',
      item: importId,
      detail: { counts: { added: 2 } },
    });
    expect((await all()).filter((c) => c.kind === 'transaction')).toEqual([]);
    expect(
      (await api<{ removed: number }>('DELETE', `/v1/imports/${importId}/transactions`)).body
        .removed,
    ).toBe(2);
    expect((await all())[0]).toMatchObject({
      who: 'you',
      what: 'undone',
      title: 'invented.ofx',
      detail: { counts: { removed: 2 } },
    });
    expect((await all()).filter((c) => c.what === 'deleted')).toEqual([]);
  });

  it('of a night counts what its steps changed', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account);
    await clear();
    const night = recordDb(db, { who: 'night', request: 'night-2026-12-28', skip: ['added'] });
    await updateStatement(night, transactionsTable, { id: txn.id }, { recurringId: 'rec_1' }).run();
    await noteNight(night, 2).run();
    expect(await only('run')).toMatchObject({
      who: 'night',
      what: 'ran',
      request: 'night-2026-12-28',
      detail: { counts: { transaction: 1, newBills: 2 } },
    });
  });
});

describe("the AI's choice", () => {
  it('has its model, how sure it was and why', async () => {
    const account = await addAccount({ type: 'checking' });
    const txn = await addTxn(account, { rawName: 'GREENLEAF', amount: -900 });
    const other = await addTxn(account, { rawName: 'CORNER MARKET', amount: -100 });
    await db
      .prepare(
        "INSERT INTO ai_examples VALUES ('ex_1', 'corner market', 'CORNER MARKET', -100, 'USD', 'cat_groceries', '2026-12-01')",
      )
      .run();
    await updateSettings(db, { aiEnabled: true });
    await clear();
    const { client: ai } = fakeAi({
      categorize: {
        [txn.id]: {
          category: 'Gifts & family',
          confidence: 0.92,
          reason: 'A florist sells presents.',
        },
      },
    });
    const { changed } = await runCategorization(
      { ...env, DB: recorded('night') },
      {},
      { client: ai },
    );
    expect(changed).toBe(2);
    const why = new Map((await all()).map((c) => [c.item, c.detail]));
    expect(why.get(txn.id)).toEqual({
      model: ai.provider,
      confidence: 0.92,
      reason: 'A florist sells presents.',
    });
    expect(why.get(other.id)).toEqual({
      confidence: 0.95,
      reason: 'You chose this one for the same shop before.',
    });
  });
});

describe('nothing secret', () => {
  /** All that was ever written for the record, as text. */
  const written = async () =>
    JSON.stringify([
      (await db.prepare('SELECT * FROM change_log').all()).results,
      (await db.prepare('SELECT * FROM change_context').all()).results,
    ]);

  it('is written down of a card: its number, its PIN or what is in its notes', async () => {
    const card = {
      kind: 'gift_card',
      name: 'Invented Market',
      merchant: null,
      currency: 'USD',
      startingBalance: 5000,
      entries: [],
      code: '6006491234567890',
      codeFormat: 'code128',
      expiresOn: null,
      notes: 'The PIN is 40731962',
      archived: false,
      sealedPin: `1.abcdef01.${'aW52ZW50'.repeat(10)}`,
    } satisfies Partial<Pass>;
    expect((await api('PUT', '/v1/passes/pass_1', card)).status).toBe(201);
    await api('PUT', '/v1/passes/pass_1', {
      ...card,
      code: '6006490987654321',
      sealedPin: `1.abcdef01.${'YW5vdGhl'.repeat(10)}`,
      notes: 'The PIN is 11223344',
    });
    await api('DELETE', '/v1/passes/pass_1');
    const text = await written();
    for (const secret of ['600649', '40731962', '11223344', 'aW52ZW50', 'YW5vdGhl', 'abcdef01'])
      expect(text).not.toContain(secret);
    const [deleted, changed, added] = await all();
    expect(added!.fields).toMatchObject({ code: [null, 'set'], sealedPin: [null, 'set'] });
    expect(changed!.fields).toEqual({
      code: ['set', 'another'],
      sealedPin: ['set', 'another'],
      notes: ['set', 'another'],
    });
    expect(deleted!.fields).toMatchObject({ code: ['set', null], name: ['Invented Market', null] });
  });

  it('is written down of keys, tokens, logins and codes', async () => {
    let now = new Date('2026-12-27T15:00:00.000Z');
    const service = (async () =>
      Response.json({ data: [{ id: 'gpt-invented' }] })) as unknown as typeof fetch;
    const { api, raw } = client({ now: () => now, fetch: service }, env);
    const secrets: string[] = [TOKEN, 'test-owner-password', 'sk-invented-0123456789'];
    // A key for the AI, one for the Chrome extension, and a bank login.
    expect((await api('PUT', '/v1/ai/keys/openai', { key: 'sk-invented-0123456789' })).status).toBe(
      200,
    );
    const extension = await api<{ token: string }>('POST', '/v1/orders/key');
    expect(extension.body.token.length).toBeGreaterThan(20);
    secrets.push(extension.body.token);
    await saveCredentials({ ...env, DB: recorded() }, 'conn_1', { password: 'invented-login' });
    secrets.push('invented-login');
    // An app that was let in.
    secrets.push(await getAccessToken(raw));
    // Two-step sign-in: its key, a code, the backup codes and the device's token.
    const { key, uri } = (await api<TwoStepSetup>('POST', '/v1/two-step/setup')).body;
    const code = await totpCode(key, stepAt(now));
    const on = (
      await api<TwoStepOnResponse>('POST', '/v1/two-step/on', { code, deviceName: 'Pixel 9' })
    ).body;
    secrets.push(key, uri, code, on.token, ...on.backupCodes);
    now = new Date(now.getTime() + 60_000);
    await api('POST', '/v1/two-step/connect', { code: '123456', deviceName: 'Laptop' });
    const entered = await api<{ token: string }>('POST', '/v1/two-step/connect', {
      code: on.backupCodes[0],
      deviceName: 'Laptop',
    });
    expect(entered.status).toBe(201);
    secrets.push('123456', entered.body.token);
    const text = await written();
    expect((await all()).length).toBeGreaterThan(4);
    for (const secret of secrets) {
      expect(secret).toBeTruthy();
      expect(text).not.toContain(secret);
      expect(text).not.toContain(secret.replaceAll('-', ''));
    }
    const hashes = await db
      .prepare(
        'SELECT token_hash AS h FROM devices UNION SELECT code_hash FROM two_step_codes UNION SELECT key_hash FROM order_import_key UNION SELECT ciphertext FROM connection_credentials',
      )
      .all<{ h: string }>();
    expect(hashes.results.length).toBeGreaterThan(10);
    for (const { h } of hashes.results) expect(text).not.toContain(h);
  });

  it("is written down of a file: neither its lines nor what a bank's error said", async () => {
    const account = await addAccount({ type: 'checking' });
    await clear();
    const csv = 'Date,Description,Amount\n2026-11-05,Whispering Pines Clinic,-81.00\n';
    await api(
      'POST',
      '/v1/imports',
      upload({ accountId: account.id, commit: 'true' }, csv, 'invented.csv'),
    );
    expect(await db.prepare('SELECT count(*) AS n FROM transactions').first('n')).toBe(1);
    expect((await all()).length).toBeGreaterThan(0);
    expect(await written()).not.toContain('Whispering');
  });
});

describe('the list', () => {
  const seed = async (n: number) =>
    db.batch(
      Array.from({ length: n }, (_, i) =>
        db
          .prepare(
            `INSERT INTO change_log (at, request, who, what, kind, item, title, fields, detail)
             VALUES (?, ?, ?, 'changed', ?, ?, ?, '{}', ?)`,
          )
          .bind(
            '2026-12-01T00:00:00.000Z',
            `r${i}`,
            i % 2 ? 'you' : 'sync',
            i % 3 ? 'transaction' : 'bill',
            `txn_${i}`,
            `Shop ${i}`,
            i === 7 ? '{"said":"Move the 100% wool scarf"}' : null,
          ),
      ),
    );

  it('comes newest first, a page at a time', async () => {
    await seed(130);
    const first = await api<ChangesResponse>('GET', '/v1/changes');
    expect(first.body.changes).toHaveLength(100);
    expect(first.body.changes[0]!.title).toBe('Shop 129');
    const rest = await api<ChangesResponse>('GET', `/v1/changes?before=${first.body.next}`);
    expect(rest.body.changes.map((c) => c.title)).toHaveLength(30);
    expect(rest.body.changes.at(-1)!.title).toBe('Shop 0');
    expect(rest.body.next).toBeNull();
  });

  it('can be narrowed to who, what kind, one entry and words', async () => {
    await seed(12);
    const get = async (query: string) =>
      (await api<ChangesResponse>('GET', `/v1/changes?${query}`)).body.changes.map((c) => c.item);
    expect(await get('who=sync&kind=bill')).toEqual(['txn_6', 'txn_0']);
    expect(await get('who=you&kind=bill,transaction')).toHaveLength(6);
    expect(await get('item=txn_4')).toEqual(['txn_4']);
    expect(await get('q=SHOP%2011')).toEqual(['txn_11']);
    // The sentence too, and a % is only a %.
    expect(await get(`q=${encodeURIComponent('100% wool')}`)).toEqual(['txn_7']);
    expect(await get(`q=${encodeURIComponent('%')}`)).toEqual(['txn_7']);
    const long = 'a longer search than the fifty bytes that D1 takes for a pattern';
    expect(await get(`q=${encodeURIComponent(long)}`)).toEqual([]);
    expect((await api('GET', '/v1/changes?who=nobody')).status).toBe(400);
    expect((await api('GET', '/v1/changes?kind=bill,secret')).status).toBe(400);
    expect((await api('GET', '/v1/changes', undefined, null)).status).toBe(401);
  });

  it('finds an amount the way the app shows it', async () => {
    const row = (item: string, fields: object) =>
      db
        .prepare(
          `INSERT INTO change_log (at, who, what, kind, item, fields)
           VALUES ('2026-12-01T00:00:00.000Z', 'you', 'changed', 'budget', ?, ?)`,
        )
        .bind(item, JSON.stringify(fields));
    await db.batch([
      row('became', { amount: [40000, 51250] }),
      row('was', { amount: [51250, 40000], currency: ['USD', 'USD'] }),
      row('spent', { amount: [null, -51250] }),
      row('round', { amount: [400, 51200] }),
      row('longer', { amount: [40000, 151250] }),
      row('large', { amount: [null, 12345600] }),
      row('named', { name: ['Shop', 'Shop 512.50'] }),
    ]);
    const find = async (q: string) =>
      (await listChanges(db, { q })).changes.map((c) => c.item).reverse();
    const same = ['became', 'was', 'spent'];
    expect(await find('512.50')).toEqual([...same, 'named']);
    for (const q of ['$512.50', '512.5', '-$512.50', '−$512.50', ' ₹512.50 '])
      expect({ q, found: await find(q) }).toMatchObject({ q, found: expect.arrayContaining(same) });
    expect(await find('$512.00')).toEqual(['round']);
    for (const q of ['₹1,23,456', '$123,456.00', '123456'])
      expect({ q, found: await find(q) }).toEqual({ q, found: ['large'] });
    // A word with a number in it is a name.
    expect(await find('Shop 512')).toEqual(['named']);
  });

  it('goes back half a year, and loses the rest in small steps', async () => {
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
         INSERT INTO change_log (at, who, what, kind, fields)
         SELECT iif(i <= 1100, '2026-06-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'), 'you', 'changed', 'tag', '{}' FROM n`,
      )
      .run();
    const now = new Date('2026-12-28T06:00:00.000Z');
    const left = async () => db.prepare('SELECT count(*) AS n FROM change_log').first('n');
    const counts: unknown[] = [];
    while (await hasOldChanges(db, now)) {
      await clearOldChanges(db, now).run();
      counts.push(await left());
    }
    expect(counts).toEqual([700, 200, 100]);
  });
});

describe('the database that notes who writes', () => {
  it('answers like the one inside it', async () => {
    const mine = recorded();
    const insert = "INSERT INTO tags (id, name, color) VALUES (?, 'Plum', 'c1') RETURNING id, name";
    expect(await mine.prepare(insert).bind('a').first()).toEqual({ id: 'a', name: 'Plum' });
    expect(await mine.prepare(insert).bind('b').first('name')).toBe('Plum');
    expect((await mine.prepare(insert).bind('c').all()).results).toEqual([
      { id: 'c', name: 'Plum' },
    ]);
    expect(
      (await mine.prepare("DELETE FROM tags WHERE id = 'c'").run()).meta.changes,
    ).toBeGreaterThan(0);
    expect(await mine.prepare("SELECT name FROM tags WHERE id = 'none'").first()).toBeNull();
    const [read, write] = await mine.batch([
      mine.prepare("SELECT count(*) AS n FROM tags WHERE color = 'c1' AND name = 'Plum'"),
      mine.prepare("DELETE FROM tags WHERE id = 'b' RETURNING id"),
    ]);
    expect([read!.results, write!.results]).toEqual([[{ n: 2 }], [{ id: 'b' }]]);
  });

  it('counts the extra statement in the budget, and leaves housekeeping alone', async () => {
    const meter = meterDb(recorded());
    await meter.db.prepare('SELECT 1').first();
    expect(meter.used()).toBe(1);
    await meter.db.prepare("DELETE FROM tags WHERE id = 'x'").run();
    expect(meter.used()).toBe(3);
    await meter.db.batch([
      meter.db.prepare("DELETE FROM tags WHERE id = 'x'"),
      meter.db.prepare("DELETE FROM tags WHERE id = 'y'"),
    ]);
    expect(meter.used()).toBe(6);
    await meter.db.prepare('DELETE FROM nightly_rows').run();
    expect(meter.used()).toBe(7);
  });

  it('knows a write when it sees one', () => {
    for (const sql of [
      'INSERT OR IGNORE INTO tags VALUES (1)',
      '\n  update transactions set a = 1',
      'DELETE FROM "rules"',
      'WITH a AS (SELECT 1) INSERT INTO tags SELECT * FROM a',
    ])
      expect(isWrite(sql), sql).toBe(true);
    for (const sql of [
      'SELECT * FROM tags',
      'WITH a AS (SELECT updated_at FROM tags) SELECT * FROM a',
      'UPDATE nightly_state SET a = 1',
      'INSERT INTO fx_rates VALUES (1)',
    ])
      expect(isWrite(sql), sql).toBe(false);
  });

  it('has no trigger on the tables that nobody asks about', async () => {
    const { results } = await db
      .prepare("SELECT DISTINCT tbl_name AS t FROM sqlite_schema WHERE type = 'trigger'")
      .all<{ t: string }>();
    expect(results.map((r) => r.t).filter((t) => UNRECORDED.test(t))).toEqual([]);
  });

  it('gives work in another name, and takes the name back', async () => {
    const mine = recorded('you');
    await expect(
      actingAs(mine, { who: 'sync', name: 'Demo Bank' }, async () => {
        await noteStatement(mine, { what: 'ran', kind: 'run' }).run();
        throw new Error('stopped');
      }),
    ).rejects.toThrow('stopped');
    expect(actorOf(mine)).toEqual({ who: 'you', name: undefined, request: 'req_1' });
    await noteStatement(mine, { what: 'ran', kind: 'run' }).run();
    expect(await told()).toEqual(['sync Demo Bank ran run', 'you ran run']);
  });
});
