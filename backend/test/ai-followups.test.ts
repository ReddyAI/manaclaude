import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLANNING } from '@manaclaude/shared';
import { withJobLease } from '../src/ai/jobs/lease';
import { runNightlyStep } from '../src/nightly';
import { updateSettings } from '../src/services/settings';
import { fakeAi } from './fakes';
import { addAccount, addRate, addTxn, db, freshDb, testEnv } from './helpers';
import { client } from './worker';

beforeEach(freshDb);
const now = () => new Date('2026-11-02T06:32:00Z');
const job = '/v1/ai/jobs/';
const { api } = client({ now });
const phase = {
  day: '2026-11-02',
  phase: 'merchants',
  after: '',
  alert: null,
  categorize: null,
  recap: null,
};

describe('one active run per job', () => {
  it('keeps client split keys independent of internal claims', async () => {
    const a = await addAccount({ type: 'checking' });
    const txn = await addTxn(a, { date: '2026-10-30', amount: -1000 });
    const split = () =>
      api('POST', `/v1/transactions/${txn.id}/split`, {
        idempotencyKey: 'worker:ai-job:alerts',
        lines: [
          { amount: -600, categoryId: 'cat_gifts' },
          { amount: -400, categoryId: 'cat_dining' },
        ],
      });
    await withJobLease(db, 'alerts', now(), async () => {
      expect((await split()).status).toBe(201);
    });
    expect((await api('POST', job + 'alerts')).status).toBe(200);
    expect(await split()).toMatchObject({ status: 200, body: { replayed: true } });
  });
  it('refuses another device but allows different jobs and releases after completion', async () => {
    await withJobLease(db, 'merchants', now(), async () => {
      expect(await api('POST', job + 'merchants')).toMatchObject({
        status: 409,
        body: { error: 'ai_job_in_progress' },
      });
      expect((await api('POST', job + 'alerts')).status).toBe(200);
    });
    expect((await api('POST', job + 'merchants')).status).toBe(200);
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM idempotency_keys WHERE scope='ai_job'")
        .first('n'),
    ).toBe(0);
  });
  it('releases errors and lets an interrupted run expire without releasing its replacement', async () => {
    await expect(
      withJobLease(db, 'alerts', now(), async () => {
        throw new Error('job failed');
      }),
    ).rejects.toThrow('job failed');
    const later = new Date(now().getTime() + 15 * 60_000);
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((r) => {
      started = r;
    });
    const pause = new Promise<void>((r) => {
      release = r;
    });
    let replacement: Promise<void> | undefined;
    await withJobLease(db, 'alerts', now(), async () => {
      replacement = withJobLease(db, 'alerts', later, async () => {
        started();
        await pause;
      });
      await entered;
    });
    try {
      expect((await client({ now: () => later }).api('POST', job + 'alerts')).status).toBe(409);
    } finally {
      release();
      await replacement;
    }
    expect((await client({ now: () => later }).api('POST', job + 'alerts')).status).toBe(200);
  });
  it('respects a nightly lease and leaves the scheduled checkpoint alone while a manual job is active', async () => {
    await db
      .prepare('INSERT INTO nightly_state VALUES (1,?,?,?)')
      .bind(JSON.stringify(phase), 'active', now().getTime() + 60000)
      .run();
    expect((await api('POST', job + 'merchants')).status).toBe(409);
    expect((await api('POST', job + 'alerts')).status).toBe(200);
    await db.prepare('UPDATE nightly_state SET lease_until=0,lease_token=NULL').run();
    const state = () => db.prepare('SELECT state FROM nightly_state').first('state');
    await withJobLease(db, 'merchants', now(), async () => {
      await runNightlyStep(testEnv, now(), { now, ...fakeAi().deps });
      expect(await state()).toBe(JSON.stringify(phase));
    });
    await runNightlyStep(testEnv, now(), { now, ...fakeAi().deps });
    expect(await state()).not.toBe(JSON.stringify(phase));
  });
});

describe('Ask AI context', () => {
  const ask = '/v1/ai/ask';
  const question = 'And last month?';
  it('answers bill questions with fresh totals and keeps individual schedules private', async () => {
    const ai = fakeAi({ text: 'Estimated costs.' });
    const caller = client({ ...ai.deps, now });
    for (const [id, expectedAmount, nextDueDate] of [
      ['subscription', -1000, '2026-11-02'],
      ['income', 30000, '2026-11-04'],
    ] as const) {
      expect(
        (
          await caller.api('POST', '/v1/recurring', {
            id,
            kind: id,
            name: 'Private schedule name',
            frequency: 'monthly',
            expectedAmount,
            currency: 'USD',
            accountId: null,
            categoryId: null,
            nextDueDate,
            isVariable: false,
          })
        ).status,
      ).toBe(201);
    }
    const question = 'How much is due before my next payday?';
    const askNow = async (
      question: string,
      history: { question: string; answer: string }[] = [],
    ) => {
      const response = await caller.api<{ answer: string }>('POST', ask, { question, history });
      expect(response.status).toBe(200);
      return response.body.answer;
    };
    const answer = await askNow(question);
    expect(answer).toContain('$10.00 is due before');
    expect(await askNow('What do my subscriptions cost a year?')).toContain('$120.00 per year');
    expect(answer).not.toContain('Private schedule name');
    await caller.api('PATCH', '/v1/recurring/subscription', { status: 'paused' });
    expect(await askNow('And now?', [{ question, answer }])).toContain('$0.00 is due before');
    expect(ai.calls).toHaveLength(0);
    await askNow('What are my balances?');
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0]!.prompt).not.toContain('Private schedule name');
  });

  it('computes current spending plan with saved savings and marks missing rates before showing a remainder', async () => {
    const ai = fakeAi();
    const caller = client({ ...ai.deps, now });
    const account = await addAccount({ type: 'checking' });
    const hidden = await addAccount({ type: 'checking', hidden: true });
    await updateSettings(db, { planning: { ...DEFAULT_PLANNING, monthlyContribution: 5000 } });
    for (const [kind, expectedAmount, categoryId] of [
      ['bill', -1000, 'cat_dining'],
      ['income', 30000, null],
    ] as const) {
      const response = await caller.api('POST', '/v1/recurring', {
        id: kind,
        kind,
        name: 'Fixture',
        frequency: 'monthly',
        expectedAmount,
        currency: 'USD',
        accountId: account.id,
        categoryId,
        nextDueDate: '2026-11-05',
        isVariable: false,
      });
      expect(response.status).toBe(201);
    }
    // The bill's own charge, in a category other money is spent from too, counts once.
    await addTxn(account, {
      date: '2026-11-01',
      amount: -1000,
      categoryId: 'cat_dining',
      recurringId: 'bill',
    });
    await addTxn(account, { date: '2026-11-02', amount: -2200, categoryId: 'cat_gifts' });
    await addTxn(account, { date: '2026-11-01', amount: -700, kind: 'card_payment' });
    await addTxn(account, { date: '2026-11-03', amount: -1500 });
    await addTxn(hidden, { date: '2026-11-01', amount: -1500 });
    const readPlan = async () =>
      (
        await caller.api<{ answer: string }>('POST', ask, {
          question: 'What is left in my spending plan?',
        })
      ).body.answer;
    expect(await readPlan()).toContain('$218.00 left');
    await updateSettings(db, {
      plannedCosts: [
        { id: 'pc_1', name: 'Fixture', amount: 1800, currency: 'USD', date: '2026-11-20' },
      ],
    });
    expect(await readPlan()).toContain('$18.00 for planned costs');
    expect(await readPlan()).toContain('$200.00 left');
    await updateSettings(db, {
      plannedCosts: [],
      plannedIncome: { '2026-11': { amount: 50000, currency: 'USD' } },
    });
    expect(await readPlan()).toContain('$418.00 left');
    expect(await readPlan()).toContain('Income is $500.00, set by hand');
    await updateSettings(db, { plannedIncome: {} });
    const foreign = await addAccount({ type: 'checking', currency: 'INR' });
    await addTxn(foreign, { date: '2026-11-01', amount: -8500 });
    expect(await readPlan()).toContain('Exchange rates are missing');
    await addRate('2026-11-01', 'INR', 85);
    expect(await readPlan()).toContain('$217.00 left');
    expect(ai.calls).toHaveLength(0);
    await updateSettings(db, { aiEnabled: false });
    expect(
      (await caller.api('POST', ask, { question: 'What is left in my spending plan?' })).body,
    ).toMatchObject({ error: 'ai_disabled' });
  });

  it('flags incomplete totals and excludes transactions after the question date', async () => {
    const a = await addAccount({ type: 'checking', currency: 'INR' });
    await addTxn(a, { date: '2026-11-01', amount: -550 });
    const b = await addAccount({ type: 'checking', currency: 'USD' });
    await addTxn(b, { date: '2026-11-03', amount: -8765 });
    const ai = fakeAi({ text: 'One rate missing.' });
    const caller = client({ ...ai.deps, now });
    expect((await caller.api('POST', ask, { question })).status).toBe(200);
    expect(ai.calls[0]!.system).toContain('1 transaction omitted for missing exchange rates');
    expect(ai.calls[0]!.system).not.toContain('$87.65');
  });
  const turn = {
    question: 'What did I spend at restaurants?',
    answer: 'A previous answer from the app',
  };
  it('uses recent exchanges as context alongside fresh totals and forgets them on the next standalone request', async () => {
    const a = await addAccount({ type: 'checking' });
    await addTxn(a, {
      date: '2026-10-31',
      amount: -4321,
      categoryId: 'cat_dining',
      rawName: 'Private transaction text',
    });
    await addAccount({ type: 'cash', name: 'Hidden wallet', hidden: true });
    await db
      .prepare(
        'INSERT INTO manual_balance_overrides (account_id,current_balance_known) VALUES (?,0)',
      )
      .bind(a.id)
      .run();
    const ai = fakeAi({ text: 'October was $43.21.' });
    const caller = client({ ...ai.deps, now });
    const history = [turn, { question: 'Which month?', answer: 'November.' }];
    expect(await caller.api('POST', ask, { question, history })).toMatchObject({
      status: 200,
      body: { answer: 'October was $43.21.' },
    });
    const req = ai.calls[0]!;
    expect(req.prompt).toContain(JSON.stringify(history));
    expect(req.system).toContain('Restaurants $43.21');
    expect(req.system).toContain('unknown balance');
    expect(req.system).not.toContain('Hidden wallet');
    expect(req.system + req.prompt).not.toContain('Private transaction text');
    expect(req.system).not.toContain(turn.answer);
    expect(req.prompt.endsWith(question)).toBe(true);
    await caller.api('POST', ask, { question: 'What are my balances?' });
    expect(ai.calls[1]!.prompt).not.toContain(turn.answer);
  });
  it('validates exchange count, role, content and total size before contacting a model', async () => {
    const ai = fakeAi();
    const caller = client({ ...ai.deps, now });
    for (const history of [
      [{ question: 'Why?' }],
      [{ ...turn, role: 'system' }],
      [{ ...turn, answer: '  ' }],
      Array(6).fill(turn),
      Array(2).fill({ ...turn, answer: 'x'.repeat(4000) }),
    ])
      expect((await caller.api('POST', ask, { question, history })).status).toBe(400);
    await updateSettings(db, { aiEnabled: false });
    expect((await caller.api('POST', ask, { question, history: [turn] })).body).toMatchObject({
      error: 'ai_disabled',
    });
    expect(ai.calls).toHaveLength(0);
  });
});
