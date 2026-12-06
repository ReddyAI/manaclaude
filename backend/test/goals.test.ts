import { beforeEach, describe, expect, it } from 'vitest';
import { selectAll } from '../src/db/table';
import { goalsTable } from '../src/db/tables';
import { addAccount, freshDb, testEnv } from './helpers';
import { client } from './worker';

/** Goals made, changed and deleted from Planning. Invented data only. */

const db = testEnv.DB;
beforeEach(freshDb);

const body = (patch: Record<string, unknown> = {}) => ({
  name: 'Invented emergency fund',
  kind: 'savings',
  targetAmount: 1_500_000,
  currency: 'USD',
  targetDate: '2027-12-31',
  accountIds: [],
  manualProgress: 250_000,
  color: 'c3',
  ...patch,
});

describe('goals from the app', () => {
  it('makes a goal under the id the app chose, and the same request again changes nothing twice', async () => {
    const api = client().api;
    const first = await api('PUT', '/v1/goals/goal_e2e_1', body({ name: '  Invented fund  ' }));
    expect(first.status).toBe(201);
    expect(first.body).toEqual({
      goal: { id: 'goal_e2e_1', ...body({ name: 'Invented fund' }) },
      created: true,
    });
    const again = await api('PUT', '/v1/goals/goal_e2e_1', body({ name: '  Invented fund  ' }));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ created: false });
    const rows = await selectAll(db, goalsTable);
    expect(rows).toEqual([{ id: 'goal_e2e_1', ...body({ name: 'Invented fund' }) }]);
    // The dataset the app reads carries it.
    const data = (await api('GET', '/v1/dataset')).body as { goals: { id: string }[] };
    expect(data.goals.map((g) => g.id)).toContain('goal_e2e_1');
  });

  it('changes every field, with accounts that count instead of a manual amount', async () => {
    const api = client().api;
    const savings = await addAccount({ type: 'savings', name: 'Invented savings' });
    await api('PUT', '/v1/goals/goal_e2e_2', body());
    const changed = body({
      name: 'Invented car',
      kind: 'purchase',
      targetAmount: 2_000_000_00,
      currency: 'INR',
      targetDate: null,
      accountIds: [savings.id, savings.id],
      manualProgress: null,
      color: 'c11',
    });
    expect((await api('PUT', '/v1/goals/goal_e2e_2', changed)).status).toBe(200);
    expect(await selectAll(db, goalsTable)).toEqual([
      { id: 'goal_e2e_2', ...changed, accountIds: [savings.id] },
    ]);
  });

  it('deletes a goal, and says so the same way twice', async () => {
    const api = client().api;
    await api('PUT', '/v1/goals/goal_e2e_3', body());
    expect((await api('DELETE', '/v1/goals/goal_e2e_3')).body).toEqual({ deleted: true });
    expect((await api('DELETE', '/v1/goals/goal_e2e_3')).body).toEqual({ deleted: false });
    expect(await selectAll(db, goalsTable)).toEqual([]);
  });

  it.each([
    ['an empty name', body({ name: '   ' })],
    ['a zero target', body({ targetAmount: 0 })],
    ['a fractional target', body({ targetAmount: 12.5 })],
    ['a negative manual amount', body({ manualProgress: -1 })],
    ['a lower-case currency', body({ currency: 'usd' })],
    ['an impossible date', body({ targetDate: '2027-02-30' })],
    ['an unknown kind', body({ kind: 'vacation' })],
    ['an unknown colour', body({ color: 'red' })],
    ['an unknown account', body({ accountIds: ['acc_missing'] })],
    ['an extra field', body({ balance: 5 })],
  ])('refuses %s and saves nothing', async (_what, bad) => {
    const res = await client().api('PUT', '/v1/goals/goal_bad', bad);
    expect(res.status).toBe(400);
    expect(await selectAll(db, goalsTable)).toEqual([]);
  });

  it('refuses an id with other characters', async () => {
    const res = await client().api('PUT', '/v1/goals/goal%20bad', body());
    expect(res.status).toBe(400);
  });

  it('needs the app token', async () => {
    const res = await client().api('PUT', '/v1/goals/goal_x', body(), 'wrong');
    expect(res.status).toBe(401);
  });
});
