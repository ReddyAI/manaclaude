import { beforeEach, describe, expect, it } from 'vitest';
import { bankReviewList } from '../src/history/reviews';
import { addTxn, allTxns, db, freshDb, testEnv } from './helpers';
import { activate, bank } from './history-fixtures';
import { client } from './worker';

beforeEach(freshDb);
const path = '/v1/dev/bank-reviews';
const localEnv = { ...testEnv, PUBLIC_URL: 'http://localhost:8787', ALLOW_SAMPLE_SEED: 'true' };
const input = {
  monefyTransactionId: 'txn_tea',
  externalId: 'sample-bank-1',
  date: '2024-04-15',
  rawName: 'Invented tea',
};

describe('local bank review fixtures', () => {
  it('requires a token, the sample seed switch and a configured loopback Worker URL', async () => {
    expect((await client({}, localEnv).api('POST', path, input, null)).status).toBe(401);
    for (const env of [
      { ...localEnv, ALLOW_SAMPLE_SEED: 'false' },
      { ...localEnv, PUBLIC_URL: 'https://mana.test' },
    ]) {
      expect((await client({}, env).api('POST', path, input)).status).toBe(404);
    }
    expect((await bankReviewList(db)).reviews).toEqual([]);
  });

  it('queues the matching Monefy purchase and replays without reopening a decision', async () => {
    const a = await bank();
    await activate();
    const t = await addTxn(a, {
      id: input.monefyTransactionId,
      amount: -1234,
      date: '2024-04-14',
      source: 'import',
      externalId: 'monefy:tea',
    });
    const { api } = client({}, localEnv);
    const first = await api<{ id: string; transactionId: string }>('POST', path, input);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ created: true, status: 'pending' });
    const detail = '/v1/history-policy/bank-reviews/' + first.body.id;
    const {
      body: { review },
    } = await api<{ review: { previewToken: string } }>('GET', detail);
    expect(review).toMatchObject({
      eligible: true,
      candidates: [{ id: t.id }],
      transaction: { id: first.body.transactionId, amount: -1234, connectionId: a.connectionId },
    });
    expect((await api('POST', path, input)).body).toEqual({ ...first.body, created: false });
    expect(await allTxns()).toHaveLength(1);
    expect(
      (await api('POST', detail, { decision: 'keep', previewToken: review.previewToken })).status,
    ).toBe(200);
    expect((await api('POST', path, input)).body).toEqual({
      ...first.body,
      status: 'kept',
      created: false,
    });
    expect((await api('POST', path, { ...input, rawName: 'Different' })).status).toBe(409);
    expect(await allTxns()).toHaveLength(2);
    expect((await bankReviewList(db)).reviews).toEqual([]);
  });

  it('rejects missing sources, invalid dates and proposals without a matching purchase', async () => {
    const { api } = client({}, localEnv);
    expect((await api('POST', path, input)).status).toBe(404);
    const a = await bank();
    await addTxn(a, {
      id: input.monefyTransactionId,
      amount: -50,
      date: '2024-04-01',
      source: 'import',
      externalId: 'monefy:early',
    });
    expect((await api('POST', path, { ...input, date: '2024-02-30' })).status).toBe(400);
    expect((await api('POST', path, input)).status).toBe(400);
    expect((await bankReviewList(db)).reviews).toEqual([]);
  });
});
