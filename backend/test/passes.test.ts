import { beforeEach, describe, expect, it } from 'vitest';
import { selectAll } from '../src/db/table';
import { passesTable } from '../src/db/tables';
import { freshDb, testEnv } from './helpers';
import { client } from './worker';

/** Gift cards and passes saved from the app. Invented data only. */

const db = testEnv.DB;
beforeEach(freshDb);

const body = (patch: Record<string, unknown> = {}) => ({
  kind: 'gift_card',
  name: 'Invented bookshop card',
  merchant: 'Invented Books',
  currency: 'USD',
  startingBalance: 5_000,
  entries: [{ id: 'e1', date: '2026-11-02', amount: -1_250, note: 'Paperbacks' }],
  code: '6006491234567890',
  codeFormat: 'code128',
  expiresOn: '2028-01-31',
  notes: null,
  archived: false,
  ...patch,
});

/** What a sealed PIN looks like. Invented: there is no PIN in it. */
const SEALED = `1.0a1b2c3d.${'Qk9P'.repeat(20)}`;

describe("a gift card's sealed PIN", () => {
  const pinOf = async () =>
    ((await client().api('GET', '/v1/passes')).body as { passes: { sealedPin: unknown }[] })
      .passes[0]!.sealedPin;

  it('keeps it as the phone sent it, and says that it can', async () => {
    const api = client().api;
    const made = await api('PUT', '/v1/passes/pass_pin', body({ sealedPin: SEALED }));
    expect(made.status).toBe(201);
    expect(await pinOf()).toBe(SEALED);
    expect((await api('GET', '/v1/passes')).body).toMatchObject({ keepsPins: true });
  });

  it('keeps it when an older app saves the card without the field, and drops it for null', async () => {
    const api = client().api;
    await api('PUT', '/v1/passes/pass_pin', body({ sealedPin: SEALED }));
    const older = await api('PUT', '/v1/passes/pass_pin', body({ name: 'Another name' }));
    expect(older.body).toMatchObject({ pass: { name: 'Another name', sealedPin: SEALED } });
    expect(await pinOf()).toBe(SEALED);
    await api('PUT', '/v1/passes/pass_pin', body({ sealedPin: null }));
    expect(await pinOf()).toBeNull();
  });

  it('drops it when the card becomes something else', async () => {
    const api = client().api;
    await api('PUT', '/v1/passes/pass_pin', body({ sealedPin: SEALED }));
    await api('PUT', '/v1/passes/pass_pin', body({ kind: 'loyalty' }));
    expect(await pinOf()).toBeNull();
  });

  it('is on no other route', async () => {
    const api = client().api;
    await api('PUT', '/v1/passes/pass_pin', body({ sealedPin: SEALED }));
    for (const path of ['/v1/dataset', '/v1/status', '/v1/settings'])
      expect(JSON.stringify((await api('GET', path)).body)).not.toContain(SEALED);
  });
});

describe('passes from the app', () => {
  it('makes a pass under the id the app chose, and the same request again keeps when it was made', async () => {
    const api = client().api;
    const first = await api('PUT', '/v1/passes/pass_e2e_1', body({ name: '  Invented card  ' }));
    expect(first.status).toBe(201);
    const made = (first.body as { pass: Record<string, unknown>; created: boolean }).pass;
    expect(first.body).toMatchObject({ created: true });
    expect(made).toMatchObject({ id: 'pass_e2e_1', ...body({ name: 'Invented card' }) });
    expect(typeof made.createdAt).toBe('string');

    const again = await api('PUT', '/v1/passes/pass_e2e_1', body({ name: 'Invented card' }));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ created: false, pass: { createdAt: made.createdAt } });
    const rows = await selectAll(db, passesTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'pass_e2e_1', ...body({ name: 'Invented card' }) });

    const list = await api('GET', '/v1/passes');
    expect(list.status).toBe(200);
    expect((list.body as { passes: { id: string }[] }).passes.map((p) => p.id)).toEqual([
      'pass_e2e_1',
    ]);
  });

  it('keeps passes out of the dataset', async () => {
    const api = client().api;
    await api('PUT', '/v1/passes/pass_e2e_ds', body());
    const data = (await api('GET', '/v1/dataset')).body as Record<string, unknown>;
    expect(data).not.toHaveProperty('passes');
  });

  it('saves a pass with no money, no code and an empty merchant as null', async () => {
    const api = client().api;
    const plain = body({
      kind: 'membership',
      name: 'Invented gym',
      merchant: '   ',
      currency: null,
      startingBalance: null,
      entries: [],
      code: 'MEMBER 0042',
      codeFormat: 'none',
      expiresOn: null,
      notes: '  Front desk scans the app  ',
      archived: true,
    });
    const res = await api('PUT', '/v1/passes/pass_e2e_2', plain);
    expect(res.status).toBe(201);
    expect((res.body as { pass: unknown }).pass).toMatchObject({
      merchant: null,
      notes: 'Front desk scans the app',
      archived: true,
      entries: [],
    });
  });

  it('keeps the kind of barcode the card carries, and none for an app that sends none', async () => {
    const api = client().api;
    const ticket = body({
      kind: 'ticket',
      currency: null,
      startingBalance: null,
      entries: [],
      code: 'SEAT 12F ROW 4',
      codeFormat: 'qr',
      codeKind: 'pdf417',
    });
    const made = await api('PUT', '/v1/passes/pass_kind', ticket);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ pass: { codeKind: 'pdf417', codeFormat: 'qr' } });
    const read = async () =>
      ((await api('GET', '/v1/passes')).body as { passes: Record<string, unknown>[] }).passes[0]!;
    expect(await read()).toMatchObject({ codeKind: 'pdf417' });
    // An older app saves the pass whole without the field: it draws the QR code it knows.
    const { codeKind: _kind, ...older } = ticket as Record<string, unknown>;
    const saved = await api('PUT', '/v1/passes/pass_kind', older);
    expect(saved.body).toMatchObject({ pass: { codeKind: null } });
    expect(await read()).toMatchObject({ codeKind: null, codeFormat: 'qr' });
  });

  it('lists archived passes too, newest first', async () => {
    const api = client().api;
    let tick = 0;
    const later = client({ now: () => new Date(Date.UTC(2026, 10, 1, 0, 0, tick++)) }).api;
    await later('PUT', '/v1/passes/pass_old', body({ archived: true }));
    await later('PUT', '/v1/passes/pass_new', body());
    const list = (await api('GET', '/v1/passes')).body as { passes: { id: string }[] };
    expect(list.passes.map((p) => p.id)).toEqual(['pass_new', 'pass_old']);
  });

  it('refuses a change that would take the balance below 0, and keeps the saved pass', async () => {
    const api = client().api;
    await api('PUT', '/v1/passes/pass_e2e_3', body());
    const res = await api(
      'PUT',
      '/v1/passes/pass_e2e_3',
      body({
        entries: [
          { id: 'e1', date: '2026-11-02', amount: -1_250, note: null },
          { id: 'e2', date: '2026-11-03', amount: -4_000, note: null },
        ],
      }),
    );
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'pass_balance_negative' });
    const rows = await selectAll(db, passesTable);
    expect(rows[0]!.entries).toHaveLength(1);
    // Spending it all, exactly to 0, is fine.
    const exact = await api(
      'PUT',
      '/v1/passes/pass_e2e_3',
      body({
        entries: [
          { id: 'e1', date: '2026-11-02', amount: -1_250, note: null },
          { id: 'e2', date: '2026-11-03', amount: -3_750, note: null },
        ],
      }),
    );
    expect(exact.status).toBe(200);
  });

  it('deletes a pass, and says so the same way twice', async () => {
    const api = client().api;
    await api('PUT', '/v1/passes/pass_e2e_4', body());
    expect((await api('DELETE', '/v1/passes/pass_e2e_4')).body).toEqual({ deleted: true });
    expect((await api('DELETE', '/v1/passes/pass_e2e_4')).body).toEqual({ deleted: false });
    expect(await selectAll(db, passesTable)).toEqual([]);
  });

  it.each([
    ['an empty name', body({ name: '   ' })],
    ['a long name', body({ name: 'x'.repeat(81) })],
    ['an unknown kind', body({ kind: 'coupon' })],
    ['an unknown code format', body({ codeFormat: 'ean13' })],
    ['an unknown kind of barcode', body({ codeKind: 'maxicode' })],
    [
      'a kind of barcode with no way for an older app to draw it',
      body({ codeFormat: 'none', codeKind: 'ean13' }),
    ],
    ['a barcode with no code', body({ code: null })],
    ['an empty code', body({ code: '' })],
    ['a Code 128 barcode with letters it cannot hold', body({ code: 'Café 12' })],
    ['a code with a control character', body({ codeFormat: 'qr', code: 'a\nb' })],
    ['a balance without a currency', body({ currency: null })],
    ['a currency without a balance', body({ startingBalance: null, entries: [] })],
    ['entries without a balance', body({ startingBalance: null, currency: null })],
    ['a negative starting balance', body({ startingBalance: -1 })],
    ['a fractional balance', body({ startingBalance: 12.5 })],
    ['a lower-case currency', body({ currency: 'usd' })],
    ['an impossible expiry', body({ expiresOn: '2027-02-30' })],
    ['an entry of 0', body({ entries: [{ id: 'e1', date: '2026-11-02', amount: 0, note: null }] })],
    [
      'an entry with an impossible date',
      body({ entries: [{ id: 'e1', date: '2026-13-01', amount: -1, note: null }] }),
    ],
    [
      'two entries with one id',
      body({
        entries: [
          { id: 'e1', date: '2026-11-02', amount: -1, note: null },
          { id: 'e1', date: '2026-11-03', amount: -1, note: null },
        ],
      }),
    ],
    [
      'too many entries',
      body({
        startingBalance: 100_000,
        entries: Array.from({ length: 501 }, (_, i) => ({
          id: `e${i}`,
          date: '2026-11-02',
          amount: -1,
          note: null,
        })),
      }),
    ],
    ['a PIN', body({ pin: '1234' })],
    ['a readable PIN in the place of a sealed one', body({ sealedPin: '1234' })],
    ['a sealed PIN that is too short', body({ sealedPin: `1.0a1b2c3d.${'A'.repeat(40)}` })],
    [
      'a sealed PIN on something else than a gift card',
      body({ kind: 'loyalty', sealedPin: SEALED }),
    ],
  ])('refuses %s and saves nothing', async (_what, bad) => {
    const res = await client().api('PUT', '/v1/passes/pass_bad', bad);
    expect(res.status).toBe(400);
    expect(await selectAll(db, passesTable)).toEqual([]);
  });

  it('refuses an id with other characters', async () => {
    const res = await client().api('PUT', '/v1/passes/pass%20bad', body());
    expect(res.status).toBe(400);
  });

  it('needs the app token', async () => {
    const api = client().api;
    expect((await api('GET', '/v1/passes', undefined, 'wrong')).status).toBe(401);
    expect((await api('PUT', '/v1/passes/pass_x', body(), 'wrong')).status).toBe(401);
    expect((await api('DELETE', '/v1/passes/pass_x', undefined, 'wrong')).status).toBe(401);
  });
});
