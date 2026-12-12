import { beforeEach, describe, expect, it } from 'vitest';
import receiptJson from './fixtures/ai/receipt-greenleaf.json';
import type { ReceiptResponse } from '@manaclaude/shared';
import {
  attachReceipt,
  matchReceipt,
  scoreReceiptMatches,
  splitByReceipt,
  uploadReceipt,
} from '../src/receipts/service';
import { selectOne } from '../src/db/table';
import { receiptsTable } from '../src/db/tables';
import { beforeBatch } from './history-fixtures';
import { fakeAi } from './fakes';
import { addAccount, addTxn, allTxns, db, freshDb, spending, testEnv } from './helpers';
import { client } from './worker';

beforeEach(freshDb);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]) as Uint8Array<ArrayBuffer>;
const photo = { bytes: JPEG, contentType: 'image/jpeg' };
const stored = (id: string) => selectOne(db, receiptsTable, 'id = ?', [id]);

describe('receipts', () => {
  it('matches a restaurant charge that includes a tip', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const t = await addTxn(card, {
      date: '2026-11-03',
      amount: -4_964,
      rawName: 'TST* GREENLEAF BISTRO',
      categoryId: 'cat_dining',
    });
    const ai = fakeAi({ receipt: receiptJson });
    const res = await uploadReceipt(testEnv, { bytes: JPEG, contentType: 'image/jpeg' }, ai.deps);
    expect(res.match).toMatchObject({ transactionId: t.id });
    expect(res.match?.reason).toContain('amount plus a tip');
    expect(res.receipt.status).toBe('matched');
  });

  it('does not match charges more than 3 days away or a different amount at a non-restaurant', async () => {
    const card = await addAccount({ type: 'credit_card' });
    await addTxn(card, { date: '2026-11-08', amount: -4_137, rawName: 'GREENLEAF BISTRO' });
    await addTxn(card, { date: '2026-11-02', amount: -4_500, rawName: 'HARDWARE STORE' });
    const res = await uploadReceipt(
      testEnv,
      { bytes: JPEG, contentType: 'image/jpeg' },
      fakeAi({ receipt: { ...receiptJson, merchant: 'Hardware Store' } }).deps,
    );
    expect(res.match).toBeNull();
    expect(res.candidates).toEqual([]);
  });

  it('leaves two equally good candidates for the user to pick', async () => {
    const card = await addAccount({ type: 'credit_card' });
    await addTxn(card, { date: '2026-11-02', amount: -4_137, rawName: 'SQ *SHOP ONE' });
    await addTxn(card, { date: '2026-11-02', amount: -4_137, rawName: 'SQ *SHOP TWO' });
    const res = await uploadReceipt(
      testEnv,
      { bytes: JPEG, contentType: 'image/jpeg' },
      fakeAi({ receipt: { ...receiptJson, merchant: 'Corner Shop' } }).deps,
    );
    expect(res.match).toBeNull();
    expect(res.candidates).toHaveLength(2);
    expect(res.receipt.status).toBe('needs_review');
  });

  it('reads the same candidates again later, without changing the receipt', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const one = await addTxn(card, { date: '2026-11-02', amount: -4_137, rawName: 'SQ *SHOP ONE' });
    const two = await addTxn(card, { date: '2026-11-02', amount: -4_137, rawName: 'SQ *SHOP TWO' });
    const res = await uploadReceipt(
      testEnv,
      { bytes: JPEG, contentType: 'image/jpeg' },
      fakeAi({ receipt: { ...receiptJson, merchant: 'Corner Shop' } }).deps,
    );
    const api = client().api;
    const later = await api<{ candidates: { transactionId: string; reason: string }[] }>(
      'GET',
      `/v1/receipts/${res.receipt.id}/candidates`,
    );
    expect(later.status).toBe(200);
    expect(later.body.candidates.map((c) => c.transactionId).sort()).toEqual(
      [one.id, two.id].sort(),
    );
    expect(later.body.candidates[0]!.reason).toMatch(/same amount/);
    const stored = await db
      .prepare('SELECT status, matched_transaction_id FROM receipts WHERE id = ?')
      .bind(res.receipt.id)
      .first();
    expect(stored).toEqual({ status: 'needs_review', matched_transaction_id: null });
    expect((await api('GET', '/v1/receipts/rcpt_missing/candidates')).status).toBe(404);
  });

  it('splits the matched charge by line items, spreading tax so the lines add up exactly', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const t = await addTxn(card, {
      date: '2026-11-02',
      amount: -4_137,
      rawName: 'GREENLEAF BISTRO',
      categoryId: 'cat_dining',
    });
    const res = await uploadReceipt(
      testEnv,
      { bytes: JPEG, contentType: 'image/jpeg' },
      fakeAi({ receipt: receiptJson }).deps,
    );
    expect(res.receipt.matchedTransactionId).toBe(t.id);
    const split = await splitByReceipt(db, res.receipt.id, 'rcpt-split-1');
    expect(split.children.map((c) => c.amount)).toEqual([-2_395, -871, -871]);
    expect(split.children.reduce((s, c) => s + c.amount, 0)).toBe(-4_137);
    const s = await spending('2026-11-01', '2026-11-30');
    expect(s.byCategory).toEqual({ cat_dining: 3_266, cat_gifts: 871 });
    expect((await splitByReceipt(db, res.receipt.id, 'rcpt-split-1')).replayed).toBe(true);
    expect((await allTxns()).filter((x) => x.splitParentId === t.id)).toHaveLength(3);
  });

  it('accepts uploads over HTTP, attaches by hand and serves the image back', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const t = await addTxn(card, { date: '2026-11-02', amount: -9_999, rawName: 'SOMEWHERE' });
    const { api, raw } = client(fakeAi({ receipt: receiptJson }).deps);
    const form = new FormData();
    form.set('file', new File([JPEG], 'r.jpg', { type: 'image/jpeg' }));
    form.set('transactionId', t.id);
    const res = await api<ReceiptResponse>('POST', '/v1/receipts', form);
    expect(res.status).toBe(201);
    expect(res.body.receipt.matchedTransactionId).toBe(t.id);
    const img = await raw(`/v1/receipts/${res.body.receipt.id}/image`, {
      headers: { authorization: 'Bearer test-app-token' },
    });
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(JPEG);
    const bad = new FormData();
    bad.set('file', new File(['x'], 'r.txt', { type: 'text/plain' }));
    expect((await api('POST', '/v1/receipts', bad)).status).toBe(400);
  });

  it('moves a receipt, returns the displaced photo to review, and accepts a repeated attachment', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const from = await addTxn(card, { amount: -100, date: '2026-11-02' });
    const to = await addTxn(card, { amount: -200, date: '2026-11-02' });
    const ai = fakeAi({ receipt: receiptJson }).deps;
    const old = (await uploadReceipt(testEnv, { ...photo, transactionId: to.id }, ai)).receipt;
    const moved = (await uploadReceipt(testEnv, { ...photo, transactionId: from.id }, ai)).receipt;
    const { api } = client();
    for (let i = 0; i < 2; i++) {
      const res = await api('POST', `/v1/receipts/${moved.id}/attach`, { transactionId: to.id });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ receipt: { id: moved.id, matchedTransactionId: to.id } });
    }
    expect((await allTxns()).map((t) => [t.id, t.receiptId])).toEqual(
      expect.arrayContaining([
        [from.id, null],
        [to.id, moved.id],
      ]),
    );
    expect(await stored(old.id)).toMatchObject({
      matchedTransactionId: null,
      status: 'needs_review',
      lineItems: old.lineItems,
      r2Key: old.r2Key,
    });
    expect(await testEnv.FILES.head(old.r2Key)).not.toBeNull();
    expect(await stored(moved.id)).toMatchObject({
      matchedTransactionId: to.id,
      status: 'matched',
    });
  });

  it('keeps the user’s choice if a proposed auto-match is claimed during upload', async () => {
    const ai = fakeAi({ receipt: receiptJson }).deps;
    const manual = (await uploadReceipt(testEnv, photo, ai)).receipt;
    const card = await addAccount({ type: 'credit_card' });
    const t = await addTxn(card, {
      amount: -4_137,
      date: '2026-11-02',
      rawName: 'GREENLEAF BISTRO',
    });
    const raced = beforeBatch(() => attachReceipt(db, manual.id, t.id));
    const incoming = await uploadReceipt({ ...testEnv, DB: raced }, photo, ai);
    expect(incoming).toMatchObject({
      receipt: { matchedTransactionId: null, status: 'needs_review' },
      match: null,
      candidates: [],
    });
    expect(await stored(incoming.receipt.id)).toEqual(incoming.receipt);
    expect(await stored(manual.id)).toMatchObject({
      matchedTransactionId: t.id,
      status: 'matched',
    });
    expect((await allTxns())[0]?.receiptId).toBe(manual.id);
  });

  it('repairs earlier one-sided matches and preserves the photo chosen on the transaction', async () => {
    const card = await addAccount({ type: 'credit_card' });
    const t = await addTxn(card, { amount: -200, date: '2026-11-02' });
    const ai = fakeAi({ receipt: receiptJson }).deps;
    const kept = (await uploadReceipt(testEnv, { ...photo, transactionId: t.id }, ai)).receipt;
    const stale = (await uploadReceipt(testEnv, photo, ai)).receipt;
    await db
      .prepare("UPDATE receipts SET matched_transaction_id = ?, status = 'matched' WHERE id = ?")
      .bind(t.id, stale.id)
      .run();
    const migration = testEnv.TEST_MIGRATIONS.find((m) => m.name === '0016_receipt_matches.sql')!;
    await db.batch(migration.queries.map((sql) => db.prepare(sql)));
    expect(await stored(kept.id)).toEqual(kept);
    expect(await stored(stale.id)).toMatchObject({
      matchedTransactionId: null,
      status: 'needs_review',
      lineItems: stale.lineItems,
      r2Key: stale.r2Key,
    });
    expect((await allTxns())[0]?.receiptId).toBe(kept.id);
  });

  it('preserves a manual selection for the incoming receipt while its match is being scored', async () => {
    const incoming = (await uploadReceipt(testEnv, photo, fakeAi({ receipt: receiptJson }).deps))
      .receipt;
    const card = await addAccount({ type: 'credit_card' });
    const suggested = await addTxn(card, {
      amount: -4_137,
      date: '2026-11-02',
      rawName: 'GREENLEAF BISTRO',
    });
    const chosen = await addTxn(card, { amount: -200, date: '2026-11-02' });
    const raced = beforeBatch(() => attachReceipt(db, incoming.id, chosen.id));
    const result = await matchReceipt(raced, incoming);
    expect(result.receipt).toMatchObject({ status: 'matched', matchedTransactionId: chosen.id });
    expect(result.receipt).toEqual(await stored(incoming.id));
    expect(result.match).toBeNull();
    expect(result.candidates).toEqual([]);
    expect((await allTxns()).find((t) => t.id === suggested.id)?.receiptId).toBeNull();
  });

  it('scores pure matches the same way the API does', () => {
    const r = {
      ...receiptJson,
      id: 'r',
      r2Key: 'k',
      total: 4_137,
      subtotal: null,
      tax: null,
      tip: null,
      lineItems: [],
      matchedTransactionId: null,
      status: 'parsed' as const,
      aiConfidence: 1,
      createdAt: '',
      updatedAt: '',
    };
    expect(scoreReceiptMatches(r, [])).toEqual([]);
  });
});
