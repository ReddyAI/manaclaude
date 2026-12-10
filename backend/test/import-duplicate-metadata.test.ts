import { beforeEach, expect, it } from 'vitest';
import { commitImport, previewImport, previewImportMetadata } from '../src/imports/service';
import { addAccount, addTxn, allTxns, db, file, freshDb, testEnv } from './helpers';
import { beforeBatch } from './history-fixtures';
import { client, upload } from './worker';

beforeEach(freshDb);
const clock = () => new Date('2026-11-06T12:00:00.000Z');
const csv =
  'Date,Description,Amount,Notes,Category\n2026-10-23,Invented tea,-4.50,From my file,Groceries';
const api = () => client({ now: clock }).api;
const route = (id: string) => '/v1/imports/' + id;
type Offer = Awaited<ReturnType<typeof previewImportMetadata>>;
async function setup(text = csv) {
  const account = await addAccount({ name: 'Invented checking', type: 'checking' });
  const kept = await addTxn(account, {
    amount: -450,
    date: '2026-10-24',
    notes: 'My existing note',
    categoryId: 'cat_shopping',
    categorySource: 'ai',
    aiCategoryConfidence: 0.8,
    source: 'connector',
    externalId: 'kept-provider-id',
    connectionId: 'invented-connection',
    userEditedFields: ['notes'],
  });
  const input = { ...file(text, 'invented.csv'), accountId: account.id };
  const preview = await previewImport(testEnv, input);
  const line = preview.rows[0]!.line;
  const target = { line, transactionId: kept.id };
  return { account, kept, input, preview, target };
}

it('previews and copies metadata onto the confirmed transaction, matches re-imports, and undoes both kinds of writes', async () => {
  const { account, kept } = await setup();
  const request = api();
  const uploadRes = await request<{ preview: { importId: string } }>(
    'POST',
    '/v1/imports',
    upload(
      { accountId: account.id },
      csv + '\n2026-10-24,Invented books,-17.50,A different purchase,Groceries',
      'invented.csv',
    ),
  );
  const path = route(uploadRes.body.preview.importId);
  expect(
    (
      await request(
        'POST',
        path + '/duplicate-metadata/preview',
        { line: 2, transactionId: kept.id },
        null,
      )
    ).status,
  ).toBe(401);
  const offer = await request<Offer>('POST', path + '/duplicate-metadata/preview', {
    line: 2,
    transactionId: kept.id,
  });
  expect(offer.status).toBe(200);
  expect(offer.body).toMatchObject({
    notes: {
      current: 'My existing note',
      imported: 'From my file',
      proposed: 'My existing note\n\nFrom my file',
      available: true,
    },
    category: { currentId: 'cat_shopping', proposedId: 'cat_groceries', available: true },
  });
  expect(await allTxns()).toEqual([kept]);
  const commit = {
    mergeLines: [
      {
        line: 2,
        transactionId: kept.id,
        previewToken: offer.body.previewToken,
        copyNotes: true,
        copyCategory: true,
      },
    ],
  };
  const result = await request('POST', path + '/commit', commit);
  expect(result.body).toMatchObject({ matched: 1, metadataMerged: 1, added: 1, skipped: 0 });
  expect((await request('POST', path + '/commit', commit)).status).toBe(409);
  expect((await request('GET', path)).body).toMatchObject({
    preview: {
      mergedRows: [{ line: 2, transactionId: kept.id, copiedNotes: true, copiedCategory: true }],
    },
  });
  const changed = (await allTxns()).find((t) => t.id === kept.id)!;
  expect(changed).toEqual({
    ...kept,
    notes: 'My existing note\n\nFrom my file',
    categoryId: 'cat_groceries',
    categorySource: 'user',
    aiCategoryConfidence: null,
    updatedAt: clock().toISOString(),
    userEditedFields: ['notes', 'categoryId'],
  });
  const again = await previewImport(testEnv, { ...file(csv, 'again.csv'), accountId: account.id });
  expect(again.rows[0]).toMatchObject({
    decision: 'already_imported',
    matchedTransactionId: kept.id,
  });
  expect(again.duplicateCandidates).toEqual([]);
  expect((await request('DELETE', path + '/transactions')).body).toEqual({
    removed: 1,
    metadataRestored: 1,
    metadataKept: 0,
  });
  expect(await allTxns()).toEqual([{ ...kept, updatedAt: expect.any(String) }]);
  expect((await request('DELETE', path + '/transactions')).body).toEqual({ removed: 0 });
  const afterUndo = await previewImport(testEnv, {
    ...file(csv, 'again.csv'),
    accountId: account.id,
  });
  expect(afterUndo.duplicateCandidates).toEqual([{ line: 2, transactionIds: [kept.id] }]);
});

it('creates a missing Monefy category only on confirmation and leaves a subsequent user edit intact on undo', async () => {
  const { kept, preview, target } = await setup(
    'date,account,category,amount,currency,converted amount,currency,description\n' +
      '10-23-26,Invented checking,Studio materials,-4.50,USD,-4.50,USD,Paint',
  );
  const offer = await previewImportMetadata(
    db,
    preview.importId,
    target.line,
    target.transactionId,
  );
  expect(offer.category).toMatchObject({
    proposedName: 'Studio materials',
    proposedId: null,
    create: true,
    available: true,
  });
  expect(
    await db.prepare('SELECT id FROM categories WHERE name = ?').bind('Studio materials').first(),
  ).toBeNull();
  await commitImport(
    testEnv,
    preview.importId,
    {
      mergeLines: [
        {
          ...target,
          previewToken: offer.previewToken,
          copyCategory: true,
        },
      ],
    },
    clock,
  );
  const merged = (await allTxns())[0]!;
  expect(merged.categoryId).toEqual(
    await db
      .prepare('SELECT id FROM categories WHERE name = ?')
      .bind('Studio materials')
      .first('id'),
  );
  expect(merged.notes).toBe(kept.notes);
  const req = api();
  await req('PATCH', '/v1/transactions/' + kept.id, { notes: 'Keep this later edit' });
  expect((await req('DELETE', route(preview.importId) + '/transactions')).body).toEqual({
    removed: 0,
    metadataRestored: 0,
    metadataKept: 1,
  });
  expect((await allTxns())[0]).toMatchObject({
    notes: 'Keep this later edit',
    categoryId: merged.categoryId,
  });
});

it('rejects stale choices, incompatible decisions and writes racing confirmation without copying anything', async () => {
  const { kept, preview, target, account } = await setup();
  const offer = await previewImportMetadata(
    db,
    preview.importId,
    target.line,
    target.transactionId,
  );
  const mergeLines = [{ ...target, copyNotes: true, previewToken: offer.previewToken }];
  await expect(
    commitImport(testEnv, preview.importId, { mergeLines, skipLines: [target.line] }, clock),
  ).rejects.toMatchObject({ code: 'invalid_import_merge' });
  const racing = beforeBatch(() =>
    db
      .prepare('UPDATE transactions SET notes = ? WHERE id = ?')
      .bind('Edit during confirmation', kept.id)
      .run(),
  );
  await expect(
    commitImport({ ...testEnv, DB: racing }, preview.importId, { mergeLines }, clock),
  ).rejects.toMatchObject({ code: 'history_policy_changed' });
  await expect(
    commitImport(testEnv, preview.importId, { mergeLines }, clock),
  ).rejects.toMatchObject({ code: 'import_preview_changed' });
  const wrong = await addTxn(account, { amount: -450, date: '2026-10-24' });
  expect(
    (
      await api()('POST', route(preview.importId) + '/duplicate-metadata/preview', {
        line: target.line,
        transactionId: wrong.id,
      })
    ).body,
  ).toMatchObject({ error: 'invalid_import_merge' });
  expect((await allTxns()).find((t) => t.id === kept.id)?.notes).toBe('Edit during confirmation');
  expect(await db.prepare('SELECT count(*) as n FROM import_metadata_merges').first('n')).toBe(0);
});
