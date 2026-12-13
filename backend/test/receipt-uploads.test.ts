import { beforeEach, expect, it } from 'vitest';
import type { ReceiptResponse } from '@manaclaude/shared';
import { uploadReceipt, attachReceipt } from '../src/receipts/service';
import { reserveUpload } from '../src/receipts/uploads';
import { freshDb, db, testEnv, addAccount, addTxn, allTxns } from './helpers';
import { fakeAi } from './fakes';
import { client, upload } from './worker';
import receiptJson from './fixtures/ai/receipt-greenleaf.json';

beforeEach(freshDb);
const photo = {
  idempotencyKey: 'photo-1',
  contentType: 'image/jpeg',
  bytes: new Uint8Array([255, 216, 255, 224]),
};
const now = () => new Date('2026-11-01T00:00:00Z');
const path = '/v1/receipts';
const images = async () => (await testEnv.FILES.list({ prefix: 'receipts/' })).objects.length;
const count = () => db.prepare('SELECT count(*) AS n FROM receipts').first('n');
const send = (key: string, bytes = photo.bytes, transactionId?: string) =>
  upload(
    { idempotencyKey: key, ...(transactionId ? { transactionId } : {}) },
    bytes,
    'receipt.jpg',
    photo.contentType,
  );

it('replays a lost reply without re-reading the image or overriding a more recent manual selection', async () => {
  const before = await images();
  const a = await addAccount({ type: 'checking' });
  const t = await addTxn(a, { date: '2026-10-01', amount: -10 });
  const other = await addTxn(a, { date: '2026-10-02', amount: -20 });
  const ai = fakeAi({ receipt: receiptJson });
  const { api } = client({ ...ai.deps, now });
  const request = () =>
    api<ReceiptResponse>('POST', path, send(photo.idempotencyKey, photo.bytes, t.id));
  const first = await request();
  expect(first).toMatchObject({
    status: 201,
    body: { replayed: false, receipt: { matchedTransactionId: t.id } },
  });
  const { id, r2Key } = first.body.receipt;
  await attachReceipt(db, id, other.id);
  expect(await request()).toMatchObject({
    status: 200,
    body: { replayed: true, receipt: { id, r2Key, matchedTransactionId: other.id }, match: null },
  });
  expect((await allTxns()).find((row) => row.id === t.id)?.receiptId).toBeNull();
  for (const changed of [
    send(photo.idempotencyKey, photo.bytes, other.id),
    send(photo.idempotencyKey, new Uint8Array([2]), t.id),
  ])
    expect(await api('POST', path, changed)).toMatchObject({
      status: 409,
      body: { error: 'idempotency_conflict' },
    });
  expect((await api('POST', path, send('not valid'))).status).toBe(400);
  expect(await images()).toBe(before + 1);
  expect(await count()).toBe(1);
  expect((await api('DELETE', path + '/' + id)).status).toBe(200);
  expect(await request()).toMatchObject({ status: 409, body: { error: 'receipt_missing' } });
  expect(ai.calls).toHaveLength(1);
  expect(await images()).toBe(before);
  expect(await count()).toBe(0);
});

it('claims the key before scanning and still permits separate intentional uploads', async () => {
  const ai = fakeAi({ receipt: receiptJson });
  let overlap: number | undefined;
  const original = ai.client.complete;
  ai.client.complete = async (req) => {
    const second = await client({ now }).api('POST', path, send(photo.idempotencyKey));
    overlap = second.status;
    return original(req);
  };
  const result = await uploadReceipt(testEnv, photo, ai.deps, now);
  expect(result.receipt.status).toBe('parsed');
  expect(overlap).toBe(409);
  expect(ai.calls).toHaveLength(1);
  const retry = await uploadReceipt(testEnv, photo, ai.deps, now);
  expect(retry.receipt.id).toBe(result.receipt.id);
  await uploadReceipt(testEnv, { ...photo, idempotencyKey: 'photo-2' }, fakeAi().deps, now);
  expect(await count()).toBe(2);
});

it('recovers an abandoned reservation using the existing image identity', async () => {
  const reserved = await reserveUpload(db, photo, now());
  const result = await uploadReceipt(
    testEnv,
    photo,
    fakeAi().deps,
    () => new Date(now().getTime() + 300000),
  );
  expect(result.receipt.id).toBe(reserved?.id);
  expect(result.receipt.status).toBe('failed');
  expect((await uploadReceipt(testEnv, photo, fakeAi().deps, now)).replayed).toBe(true);
  expect(await count()).toBe(1);
});

it('removes a staged image and releases the key if the save rolls back', async () => {
  const before = await images();
  await db
    .prepare(
      "CREATE TRIGGER fail_receipt BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT,'injected'); END",
    )
    .run();
  try {
    await expect(uploadReceipt(testEnv, photo, fakeAi().deps, now)).rejects.toThrow(/injected/);
  } finally {
    await db.prepare('DROP TRIGGER fail_receipt').run();
  }
  expect(await images()).toBe(before);
  expect(await count()).toBe(0);
  expect((await uploadReceipt(testEnv, photo, fakeAi().deps, now)).replayed).toBe(false);
});

it('keeps a committed image if its database acknowledgement is lost', async () => {
  const lost = new Proxy(db, {
    get(target, prop) {
      if (prop === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          await target.batch(statements);
          throw new Error('lost acknowledgement');
        };
      const value: unknown = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const ai = fakeAi({ receipt: receiptJson });
  await expect(uploadReceipt({ ...testEnv, DB: lost }, photo, ai.deps, now)).rejects.toThrow(
    /lost acknowledgement/,
  );
  const saved = await uploadReceipt(testEnv, photo, ai.deps, now);
  expect(saved.replayed).toBe(true);
  expect(await testEnv.FILES.head(saved.receipt.r2Key)).not.toBeNull();
  expect(await count()).toBe(1);
  expect(ai.calls).toHaveLength(1);
});
