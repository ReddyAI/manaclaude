import { beforeEach, describe, expect, it } from 'vitest';
import type { Account, RecurringItem, Transaction } from '@manaclaude/shared';
import { runRecurringDetection } from '../src/ai/jobs/recurring';
import { runNightlyStep } from '../src/nightly';
import { insertStatement, selectAll } from '../src/db/table';
import { recurringTable, transactionsTable } from '../src/db/tables';
import { updateSettings } from '../src/services/settings';
import { splitTransaction } from '../src/services/splits';
import { addAccount, addTxn, db, freshDb, testEnv } from './helpers';
import { client } from './worker';

/** Bills changed by hand, and the nightly run keeping to it. Invented data only. */

const NOW = new Date('2026-11-02T06:32:00Z');
const api = client({ now: () => NOW }).api;
type Change = { recurring: RecurringItem; transactions: Transaction[] };

let card: Account;
let other: Account;
beforeEach(async () => {
  await freshDb();
  await updateSettings(db, { aiEnabled: false });
  card = await addAccount({ id: 'acc_card', type: 'credit_card' });
  other = await addAccount({ id: 'acc_other', type: 'credit_card' });
});

const items = () => selectAll(db, recurringTable, '', [], 'id');
const tiedTo = async (id: string) =>
  (await selectAll(db, transactionsTable, 'recurring_id = ?', [id], 'date, id')).map((t) => t.id);
const detect = (today = '2026-11-02') => runRecurringDetection(testEnv, undefined, today);
async function charge(id: string, date: string, amount: number, rawName: string, account = card) {
  return addTxn(account, { id, date, amount, rawName, name: rawName });
}
/** Three months of one, found by the nightly run. */
async function streamflix(): Promise<RecurringItem> {
  await charge('s1', '2026-08-12', -1_549, 'STREAMFLIX.COM');
  await charge('s2', '2026-09-12', -1_549, 'STREAMFLIX.COM');
  await charge('s3', '2026-10-12', -1_549, 'STREAMFLIX.COM');
  await detect();
  return (await items())[0]!;
}

describe('editing a bill', () => {
  it('keeps what you set until the next charge, and how often it comes for good', async () => {
    const found = await streamflix();
    expect(found).toMatchObject({ nextDueDate: '2026-11-12', edits: [], matches: [] });
    const res = await api<Change>('PATCH', `/v1/recurring/${found.id}`, {
      name: 'Films',
      kind: 'subscription',
      frequency: 'quarterly',
      expectedAmount: -1_999,
      nextDueDate: '2026-11-15',
      categoryId: 'cat_subscriptions',
    });
    expect(res.status).toBe(200);
    expect(res.body.recurring).toMatchObject({
      name: 'Films',
      frequency: 'quarterly',
      expectedAmount: -1_999,
      nextDueDate: '2026-11-15',
      edits: [
        { field: 'frequency', on: '2026-11-02' },
        { field: 'expectedAmount', on: '2026-11-02' },
        { field: 'nextDueDate', on: '2026-11-02' },
      ],
      // The bank still calls it by the old name.
      matches: [{ name: 'streamflix com' }],
    });
    await detect();
    expect(await items()).toEqual([
      { ...res.body.recurring, aiConfidence: expect.any(Number) as number },
    ]);

    // The next charge is what it costs now, and moves the date on.
    await charge('s4', '2026-11-12', -1_799, 'STREAMFLIX.COM');
    await detect('2026-11-13');
    expect(await items()).toMatchObject([
      {
        id: found.id,
        name: 'Films',
        expectedAmount: -1_799,
        lastDate: '2026-11-12',
        frequency: 'quarterly',
        nextDueDate: '2027-02-12',
        edits: [{ field: 'frequency', on: '2026-11-02' }],
      },
    ]);
    expect(await tiedTo(found.id)).toEqual(['s1', 's2', 's3', 's4']);
  });

  it('notes nothing for a field that did not change', async () => {
    const found = await streamflix();
    const res = await api<Change>('PATCH', `/v1/recurring/${found.id}`, {
      name: found.name,
      frequency: 'monthly',
      expectedAmount: -1_549,
      isVariable: false,
      decision: 'keep',
    });
    expect(res.body).toEqual({ recurring: { ...found, decision: 'keep' }, transactions: [] });
  });

  it('still answers a decision and a status as before', async () => {
    const found = await streamflix();
    const path = `/v1/recurring/${found.id}`;
    expect((await api<Change>('PATCH', path, { status: 'cancelled' })).body.recurring).toEqual({
      ...found,
      status: 'cancelled',
      decision: 'cancel',
    });
    expect((await api<Change>('PATCH', path, { status: 'active' })).body.recurring).toMatchObject({
      status: 'active',
      decision: 'cancel',
    });
    expect((await api('PATCH', '/v1/recurring/none', { decision: 'keep' })).status).toBe(404);
  });

  it('follows a bill to another card without making a second one', async () => {
    const found = await streamflix();
    await api('PATCH', `/v1/recurring/${found.id}`, { accountId: other.id });
    await detect();
    // Nothing charged there yet: its past is still the old card's.
    expect(await items()).toHaveLength(1);
    await charge('n1', '2026-11-12', -1_549, 'STREAMFLIX.COM', other);
    await detect('2026-11-13');
    expect(await items()).toMatchObject([
      { id: found.id, accountId: other.id, lastDate: '2026-11-12', nextDueDate: '2026-12-12' },
    ]);
    // The old card's charges stay with it, and don't pull it back.
    await detect('2026-11-14');
    expect(await items()).toMatchObject([{ accountId: other.id, lastDate: '2026-11-12' }]);
    expect(await tiedTo(found.id)).toEqual(['s1', 's2', 's3', 'n1']);
  });

  it.each([
    ['income below 0', { kind: 'income' }],
    ['a bill above 0', { expectedAmount: 100 }],
    ['an amount of 0', { expectedAmount: 0 }],
    ['an empty name', { name: ' ' }],
    ['an impossible date', { nextDueDate: '2026-02-30' }],
    ['an unknown account', { accountId: 'acc_missing' }],
    ['an unknown category', { categoryId: 'cat_missing' }],
    ['another currency', { currency: 'INR' }],
    ['a name nobody tied', { matches: [{ name: 'streamflix com' }] }],
  ])('refuses %s and saves nothing', async (_what, body) => {
    const found = await streamflix();
    expect((await api('PATCH', `/v1/recurring/${found.id}`, body)).status).toBe(400);
    expect(await items()).toEqual([found]);
  });
});

describe('tying a charge to a bill', () => {
  it('ties one, and the nightly run leaves it there', async () => {
    const found = await streamflix();
    await charge('x1', '2026-10-28', -1_699, 'SF DIGITAL MEDIA');
    const res = await api<Change>('POST', `/v1/recurring/${found.id}/charges`, {
      transactionId: 'x1',
      alike: 'none',
    });
    expect(res.status).toBe(200);
    expect(res.body.recurring).toMatchObject({
      lastDate: '2026-10-28',
      expectedAmount: -1_699,
      nextDueDate: '2026-11-28',
      matches: [],
    });
    expect(res.body.recurring.priceHistory).toHaveLength(4);
    expect(res.body.transactions).toMatchObject([
      { id: 'x1', recurringId: found.id, userEditedFields: ['recurringId'] },
    ]);
    await charge('x2', '2026-11-01', -1_699, 'SF DIGITAL MEDIA');
    await detect();
    expect(await tiedTo(found.id)).toEqual(['s1', 's2', 's3', 'x1']);
  });

  it('brings every charge of that name along, before and after', async () => {
    const found = await streamflix();
    await charge('x0', '2026-07-12', -1_549, 'SF DIGITAL MEDIA 0711', other);
    await charge('x1', '2026-10-28', -1_699, 'SF DIGITAL MEDIA', other);
    await charge('no', '2026-10-28', -1_699, 'DIGITAL MEDIA WORLD', other);
    const res = await api<Change>('POST', `/v1/recurring/${found.id}/charges`, {
      transactionId: 'x1',
      alike: 'all',
    });
    // It moved to the other card, so the name it had on the first one is kept too.
    expect(res.body.recurring).toMatchObject({
      accountId: other.id,
      matches: [{ name: 'sf digital media' }, { name: 'streamflix com' }],
    });
    expect(res.body.transactions.map((t) => t.id).sort()).toEqual(['x0', 'x1']);
    await charge('x2', '2026-11-28', -1_699, 'SF DIGITAL MEDIA', other);
    await detect('2026-11-29');
    expect(await items()).toMatchObject([
      { id: found.id, accountId: other.id, lastDate: '2026-11-28', nextDueDate: '2026-12-28' },
    ]);
    expect(await tiedTo(found.id)).toEqual(['x0', 's1', 's2', 's3', 'x1', 'x2']);
  });

  it('can take only charges of about that much from a shop that bills many things', async () => {
    await api('POST', '/v1/recurring', {
      id: 'rec_cloud',
      name: 'Photo storage',
      kind: 'subscription',
      frequency: 'monthly',
      expectedAmount: -299,
      currency: 'USD',
      accountId: card.id,
      categoryId: null,
      nextDueDate: null,
      isVariable: false,
    });
    await charge('a1', '2026-09-03', -299, 'APPLE.COM/BILL');
    await charge('a2', '2026-09-20', -1_499, 'APPLE.COM/BILL');
    await charge('a3', '2026-10-03', -299, 'APPLE.COM/BILL');
    const res = await api<Change>('POST', '/v1/recurring/rec_cloud/charges', {
      transactionId: 'a3',
      alike: 'about',
    });
    expect(res.body.recurring).toMatchObject({
      matches: [{ name: 'apple com bill', about: -299 }],
      nextDueDate: '2026-11-03',
    });
    await charge('a4', '2026-11-03', -299, 'APPLE.COM/BILL');
    await charge('a5', '2026-11-04', -99, 'APPLE.COM/BILL');
    await detect('2026-11-05');
    expect(await tiedTo('rec_cloud')).toEqual(['a1', 'a3', 'a4']);
    expect(await items()).toMatchObject([
      { id: 'rec_cloud', lastDate: '2026-11-03', nextDueDate: '2026-12-03' },
    ]);
  });

  it('moves a charge from one bill to another', async () => {
    const found = await streamflix();
    await db.batch([
      insertStatement(db, recurringTable, { ...found, id: 'rec_second', name: 'Second' }),
    ]);
    const res = await api<Change & { left: RecurringItem }>(
      'POST',
      '/v1/recurring/rec_second/charges',
      { transactionId: 's3', alike: 'none' },
    );
    // The one it came from goes by the charge before.
    expect(res.body.left).toMatchObject({
      id: found.id,
      lastDate: '2026-09-12',
      nextDueDate: '2026-10-12',
    });
    expect((await items()).find((r) => r.id === found.id)).toEqual(res.body.left);
    expect(await tiedTo('rec_second')).toEqual(['s3']);
    await detect();
    expect(await tiedTo('rec_second')).toEqual(['s3']);
  });

  it('refuses what cannot be a charge of it', async () => {
    const found = await streamflix();
    const rupees = await addAccount({ type: 'checking', currency: 'INR' });
    await charge('refund', '2026-10-20', 1_549, 'STREAMFLIX.COM');
    await charge('rupees', '2026-10-20', -64_900, 'STREAMFLIX.COM', rupees);
    const whole = await charge('whole', '2026-10-21', -2_000, 'STREAMFLIX.COM');
    const { children } = await splitTransaction(db, {
      parentTransactionId: whole.id,
      idempotencyKey: 'k1',
      lines: [
        { amount: -1_000, categoryId: null },
        { amount: -1_000, categoryId: null },
      ],
    });
    for (const transactionId of ['refund', 'rupees', children[0]!.id]) {
      const res = await api('POST', `/v1/recurring/${found.id}/charges`, {
        transactionId,
        alike: 'none',
      });
      expect(res).toMatchObject({ status: 400, body: { error: 'not_a_charge' } });
    }
    expect(
      (
        await api('POST', `/v1/recurring/${found.id}/charges`, {
          transactionId: 'missing',
          alike: 'none',
        })
      ).status,
    ).toBe(404);
    expect(await tiedTo(found.id)).toEqual(['s1', 's2', 's3']);
  });
});

describe('taking a charge off a bill', () => {
  it('takes one off for good, and the bill goes by the ones left', async () => {
    const found = await streamflix();
    const path = `/v1/recurring/${found.id}/charges/s3`;
    const res = await api<Change>('DELETE', path);
    expect(res.body.recurring).toMatchObject({ lastDate: '2026-09-12', nextDueDate: '2026-10-12' });
    expect(res.body.transactions).toMatchObject([
      { id: 's3', recurringId: null, userEditedFields: ['recurringId'] },
    ]);
    // The same request again changes nothing.
    expect((await api<Change>('DELETE', path)).body.recurring).toEqual(res.body.recurring);
    await detect();
    expect(await tiedTo(found.id)).toEqual(['s1', 's2']);
  });

  it('keeps off one the nightly run has yet to tie, and leaves one of another bill', async () => {
    const found = await streamflix();
    await charge('s4', '2026-11-01', -1_549, 'STREAMFLIX.COM');
    const res = await api<Change>('DELETE', `/v1/recurring/${found.id}/charges/s4`);
    expect(res.body.recurring).toEqual(found);
    expect(res.body.transactions).toMatchObject([
      { id: 's4', recurringId: null, userEditedFields: ['recurringId'] },
    ]);
    await detect();
    expect(await tiedTo(found.id)).toEqual(['s1', 's2', 's3']);
    await insertStatement(db, recurringTable, { ...found, id: 'rec_second' }).run();
    const other = await api<Change>('DELETE', '/v1/recurring/rec_second/charges/s3');
    expect(other.body.transactions).toMatchObject([{ id: 's3', recurringId: found.id }]);
  });

  it('forgets a name with the charges that came by it', async () => {
    const found = await streamflix();
    await charge('x1', '2026-10-28', -1_699, 'SF DIGITAL MEDIA');
    await charge('x0', '2026-07-28', -1_699, 'SF DIGITAL MEDIA');
    await api('POST', `/v1/recurring/${found.id}/charges`, { transactionId: 'x1', alike: 'all' });
    const res = await api<Change>('PATCH', `/v1/recurring/${found.id}`, { matches: [] });
    expect(res.body.recurring).toMatchObject({ matches: [], lastDate: '2026-10-28' });
    // The one you tied yourself stays.
    expect(res.body.transactions.map((t) => t.id)).toEqual(['x0']);
    expect(await tiedTo(found.id)).toEqual(['s1', 's2', 's3', 'x1']);
  });
});

describe('a bill you added yourself', () => {
  const add = (patch: Partial<RecurringItem> = {}) =>
    api('POST', '/v1/recurring', {
      id: 'rec_mine',
      name: 'Streamflix',
      kind: 'subscription',
      frequency: 'monthly',
      expectedAmount: -1_500,
      currency: 'USD',
      accountId: card.id,
      categoryId: null,
      nextDueDate: '2026-10-12',
      isVariable: false,
      ...patch,
    });

  it('follows its charges from the first one', async () => {
    await add();
    await charge('s1', '2026-10-13', -1_549, 'STREAMFLIX.COM 866-555');
    await charge('no', '2026-10-14', -9_900, 'STREAMFLIX.COM 866-555');
    await detect();
    expect(await items()).toMatchObject([
      {
        id: 'rec_mine',
        name: 'Streamflix',
        lastDate: '2026-10-13',
        nextDueDate: '2026-11-13',
        expectedAmount: -1_549,
      },
    ]);
    expect(await tiedTo('rec_mine')).toEqual(['s1']);
  });

  it('leaves another account and direction alone', async () => {
    await add();
    await charge('s1', '2026-10-13', -1_549, 'STREAMFLIX.COM', other);
    await charge('s2', '2026-10-13', 1_549, 'STREAMFLIX.COM');
    await detect();
    expect(await tiedTo('rec_mine')).toEqual([]);
  });
});

it('comes to the same in the paged nightly run', async () => {
  const found = await streamflix();
  await charge('x1', '2026-10-28', -1_699, 'SF DIGITAL MEDIA', other);
  await charge('x0', '2026-07-28', -1_699, 'SF DIGITAL MEDIA', other);
  await charge('off', '2026-07-12', -1_549, 'STREAMFLIX.COM');
  await api('PATCH', `/v1/recurring/${found.id}`, { name: 'Films' });
  await api('POST', `/v1/recurring/${found.id}/charges`, { transactionId: 'x1', alike: 'all' });
  await api('POST', `/v1/recurring/${found.id}/charges`, { transactionId: 'off', alike: 'none' });
  await api('DELETE', `/v1/recurring/${found.id}/charges/off`);
  await charge('x2', '2026-11-01', -1_699, 'SF DIGITAL MEDIA', other);
  const before = (await items())[0]!;

  let phase = '';
  for (let i = 0; i < 200 && phase !== 'done'; i += 1) {
    await runNightlyStep(testEnv, NOW, { now: () => NOW });
    const row = await db.prepare('SELECT state FROM nightly_state').first<string>('state');
    phase = (JSON.parse(row!) as { phase: string }).phase;
  }
  expect(phase).toBe('done');
  expect(await items()).toMatchObject([
    {
      id: found.id,
      name: 'Films',
      accountId: other.id,
      lastDate: '2026-11-01',
      expectedAmount: -1_699,
      matches: before.matches,
    },
  ]);
  expect(await tiedTo(found.id)).toEqual(['x0', 's1', 's2', 's3', 'x1', 'x2']);
});

it("reads a bill's charges by index", async () => {
  const plan = await db
    .prepare(
      `EXPLAIN QUERY PLAN SELECT * FROM transactions
      WHERE recurring_id IN (SELECT value FROM json_each('["a"]')) AND date BETWEEN '2026-01-01' AND '2026-12-31'`,
    )
    .all<{ detail: string }>();
  expect(plan.results.some((r) => r.detail.includes('transactions_recurring'))).toBe(true);
});
