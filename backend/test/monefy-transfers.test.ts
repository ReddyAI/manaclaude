import { beforeEach, expect, it } from 'vitest';
import { selectAll } from '../src/db/table';
import { accountsTable, categoriesTable, transferLinksTable } from '../src/db/tables';
import { parseMonefyCsv } from '../src/imports/monefy';
import { commitImport, previewImport, undoImport } from '../src/imports/service';
import { activate, bank, historyFile } from './history-fixtures';
import { addAccount, allTxns, db, freshDb, spending, testEnv } from './helpers';
import { client, upload } from './worker';

beforeEach(freshDb);
const header = 'date,account,category,amount,currency,converted amount,currency,description';
const out = '2024-04-11,Wallet,To \'Savings\',"-1,250.00",USD,-1250,USD,Travel';
const into = "2024-04-11,Savings,From 'Wallet',1250.00,USD,1250,USD,Travel";
const ordinary = '2024-04-12,Wallet,Books,-6,USD,-6,USD,Invented purchase';

it('saves verified rows and a confirmed transfer link together, excludes the legs from reports, and undoes the pair', async () => {
  const request = client().api;
  const wallet = await addAccount({ type: 'checking', name: 'Wallet' });
  const savings = await addAccount({ type: 'savings', name: 'Savings' });
  const fileText = [header, into, ordinary, out].join('\n');
  const uploadFile = () =>
    request<{ preview: Awaited<ReturnType<typeof previewImport>> }>(
      'POST',
      '/v1/imports',
      upload(
        { accountMappings: JSON.stringify({ Wallet: wallet.id, Savings: savings.id }) },
        fileText,
        'invented.csv',
      ),
    );
  const {
    status,
    body: { preview: p },
  } = await uploadFile();
  expect(status).toBe(201);
  expect(p.errors).toEqual([]);
  expect(p.monefyTransfers).toEqual([{ outLine: 4, inLine: 2 }]);
  expect(p.rows.filter((row) => row.transferHint)).toMatchObject([
    { accountId: savings.id, amount: 125000, categoryName: null, kindHint: 'transfer' },
    { accountId: wallet.id, amount: -125000, categoryName: null, kindHint: 'transfer' },
  ]);
  const path = '/v1/imports/' + p.importId;
  expect((await request('POST', path + '/commit', { skipLines: [2] })).body).toMatchObject({
    error: 'import_transfer_requires_pair',
  });
  expect(await allTxns()).toEqual([]);
  expect((await request('POST', path + '/commit', {})).body).toMatchObject({ added: 3, linked: 1 });
  const links = await selectAll(db, transferLinksTable);
  expect(links).toMatchObject([
    { status: 'confirmed', kind: 'transfer', impliedRate: 1, outAmount: 125000, inAmount: 125000 },
  ]);
  expect(
    (await allTxns()).filter((t) => t.kind === 'transfer').map((t) => t.transferLinkId),
  ).toEqual([links[0]?.id, links[0]?.id]);
  expect(await spending('2024-04-01', '2024-04-30')).toMatchObject({ spending: 600, income: 0 });
  expect((await selectAll(db, categoriesTable)).map((c) => c.name)).not.toContain("From 'Wallet'");
  const repeat = (await uploadFile()).body.preview;
  expect(
    (await request('POST', '/v1/imports/' + repeat.importId + '/commit', {})).body,
  ).toMatchObject({ added: 0, matched: 3, linked: 0 });
  expect((await request('DELETE', path + '/transactions')).body).toEqual({ removed: 3 });
  expect(await allTxns()).toEqual([]);
  expect(await selectAll(db, transferLinksTable)).toMatchObject([{ status: 'rejected' }]);
});

it('requires reciprocal markers and keeps incomplete, ambiguous and opening rows out of spending', async () => {
  const rows = [
    out,
    out.replace('Travel', 'Other trip'),
    into,
    "2024-04-12,Wallet,To 'Foreign',-10,USD,-10,USD,FX",
    "2024-04-12,Foreign,From 'Wallet',850,INR,10,USD,FX",
    "2024-04-10,Wallet,Initial balance 'Wallet',30,USD,30,USD,",
    '2024-04-12,Wallet,From Grandma,5,USD,5,USD,Gift',
  ];
  const parsed = await parseMonefyCsv([header, ...rows].join('\n'));
  expect(parsed.monefy.transfers).toEqual([
    { outLine: 2, inLine: 4 },
    { outLine: 5, inLine: 6 },
  ]);
  expect(parsed.errors.map((e) => e.line).sort()).toEqual([3, 7]);
  expect(parsed.rows.at(-1)).toMatchObject({
    amount: 500,
    transferHint: false,
    categoryName: 'From Grandma',
  });
  const ambiguous = await parseMonefyCsv(
    [
      header,
      out,
      out.replace('Travel', 'Other trip'),
      into.replace('Travel', 'Different'),
      into.replace('Travel', 'Another'),
    ].join('\n'),
  );
  expect(ambiguous.rows).toEqual([]);
  expect(ambiguous.errors).toHaveLength(4);
  const duplicate = await parseMonefyCsv([header, out, into, out, into].join('\n'));
  expect(duplicate.monefy.transfers).toHaveLength(2);
  expect(new Set(duplicate.rows.map((r) => r.externalId)).size).toBe(4);
});

it('leaves an unpaired policy-filtered leg in review and never saves it as spending', async () => {
  const a = await bank('Savings');
  await activate();
  const p = await previewImport(testEnv, {
    ...historyFile([out.replace('04-11', '04-17'), into.replace('04-11', '04-17'), ordinary]),
    accountMappings: { Savings: a.id },
  });
  expect(p.historyPolicy?.excludedRows.map((r) => r.line)).toEqual([3]);
  expect(p.monefyTransfers).toEqual([]);
  expect(p.errors).toMatchObject([
    { line: 2, message: expect.stringContaining('History sources') },
  ]);
  await expect(commitImport(testEnv, p.importId)).rejects.toMatchObject({
    code: 'import_parse_errors',
  });
  expect(await commitImport(testEnv, p.importId, { skipLines: [2] })).toMatchObject({
    added: 1,
    linked: 0,
    policyExcluded: 1,
    skipped: 2,
  });
  expect(await allTxns()).toMatchObject([{ amount: -600, kind: 'regular' }]);
});

it('separates mixed currency and safely reuses imported accounts when a later file has just one currency', async () => {
  const inr = '2024-04-13,Wallet,Books,-450,INR,-5,USD,Invented book';
  const p = await previewImport(testEnv, historyFile([ordinary, inr]));
  expect(p.errors).toEqual([]);
  expect(p.accountsToCreate).toMatchObject([
    { name: 'Wallet (USD)', currency: 'USD' },
    { name: 'Wallet (INR)', currency: 'INR' },
  ]);
  expect(await commitImport(testEnv, p.importId)).toMatchObject({ added: 2 });
  const old = await allTxns();
  expect(old).toMatchObject([
    { amount: -600, currency: 'USD' },
    { amount: -45000, currency: 'INR' },
  ]);
  const repeat = await previewImport(testEnv, historyFile([inr, ordinary]));
  expect(repeat.rows.map((r) => r.matchedTransactionId)).toEqual([old[1]?.id, old[0]?.id]);
  const narrowed = await previewImport(testEnv, historyFile([inr]));
  expect(narrowed.rows[0]).toMatchObject({
    accountId: old[1]?.accountId,
    matchedTransactionId: old[1]?.id,
  });
  expect(narrowed.accountsToCreate).toEqual([]);
  expect(await selectAll(db, accountsTable)).toHaveLength(2);
  const literal = await previewImport(
    testEnv,
    historyFile([inr.replace('Wallet,', 'Wallet (INR),')]),
  );
  expect(literal.rows[0]).toMatchObject({ accountId: null, decision: 'needs_account' });
});

it('rejects a destination collision and rolls back when a previously moved source row collides with a pair insert', async () => {
  const account = await addAccount({ type: 'checking', name: 'One' });
  const same = await previewImport(testEnv, {
    ...historyFile([out, into]),
    accountMappings: { Wallet: account.id, Savings: account.id },
  });
  await expect(commitImport(testEnv, same.importId)).rejects.toMatchObject({
    code: 'import_transfer_requires_pair',
  });
  const p = await previewImport(testEnv, historyFile([out, into]));
  expect(await commitImport(testEnv, p.importId)).toMatchObject({ added: 2, linked: 1 });
  const old = await allTxns();
  await db
    .prepare('UPDATE transactions SET date = ? WHERE id = ?')
    .bind('2024-03-11', old.find((r) => r.amount < 0)!.id)
    .run();
  await db
    .prepare('UPDATE transactions SET date = ? WHERE id = ?')
    .bind('2024-03-12', old.find((r) => r.amount > 0)!.id)
    .run();
  const retry = await previewImport(testEnv, historyFile([out, into, ordinary]));
  await expect(commitImport(testEnv, retry.importId)).rejects.toMatchObject({
    code: 'import_preview_changed',
  });
  expect(await allTxns()).toHaveLength(2);
  expect(await selectAll(db, transferLinksTable)).toHaveLength(1);
  expect(await undoImport(db, p.importId)).toEqual({ removed: 2 });
});

const fxOut = "2024-04-12,Wallet,To 'Foreign',-10,USD,-10,USD,Remittance";
const fxIn = "2024-04-12,Foreign,From 'Wallet',850,INR,10,USD,Remittance";

it('preserves both original currencies, computes the implied rate, and treats an FX pair as one transfer through repeat and undo', async () => {
  const us = await addAccount({ type: 'checking' });
  const india = await addAccount({ type: 'savings', currency: 'INR' });
  const input = {
    ...historyFile([fxIn, fxOut]),
    accountMappings: { Wallet: us.id, Foreign: india.id },
  };
  const preview = await previewImport(testEnv, input);
  expect(preview.errors).toEqual([]);
  expect(preview.monefyTransfers).toEqual([{ outLine: 3, inLine: 2 }]);
  await expect(commitImport(testEnv, preview.importId, { skipLines: [3] })).rejects.toMatchObject({
    code: 'import_transfer_requires_pair',
  });
  expect(await allTxns()).toEqual([]);
  expect(await commitImport(testEnv, preview.importId)).toMatchObject({ added: 2, linked: 1 });
  const [link] = await selectAll(db, transferLinksTable);
  expect(link).toMatchObject({
    status: 'confirmed',
    kind: 'transfer',
    outAmount: 1000,
    outCurrency: 'USD',
    inAmount: 85000,
    inCurrency: 'INR',
    impliedRate: 85,
  });
  expect(await allTxns()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        accountId: us.id,
        amount: -1000,
        currency: 'USD',
        transferLinkId: link!.id,
      }),
      expect.objectContaining({
        accountId: india.id,
        amount: 85000,
        currency: 'INR',
        transferLinkId: link!.id,
      }),
    ]),
  );
  expect(await spending('2024-04-01', '2024-04-30')).toMatchObject({ income: 0, spending: 0 });
  const again = await previewImport(testEnv, input);
  expect(await commitImport(testEnv, again.importId)).toMatchObject({
    added: 0,
    matched: 2,
    linked: 0,
  });
  expect(await undoImport(db, preview.importId)).toEqual({ removed: 2 });
  expect(await allTxns()).toEqual([]);
});

it('uses exact converted minor units in a third currency, retaining separate identical payments', async () => {
  const debit = fxOut.replace('-10,USD,-10,USD', '-10,USD,-1500,JPY');
  const credit = fxIn.replace('850,INR,10,USD', '850,INR,1500,JPY');
  const parsed = await parseMonefyCsv([header, debit, credit, credit, debit].join('\n'));
  expect(parsed.monefy.transfers).toEqual([
    { outLine: 2, inLine: 3 },
    { outLine: 5, inLine: 4 },
  ]);
  expect(parsed.rows[0]?.notes).toContain('-1500 JPY');
  expect(new Set(parsed.rows.map((r) => r.externalId)).size).toBe(4);
  const ambiguous = await parseMonefyCsv(
    [
      header,
      debit,
      credit,
      debit.replace('-10,USD', '-11,USD'),
      credit.replace('850,INR', '851,INR'),
    ].join('\n'),
  );
  expect(ambiguous.rows).toEqual([]);
  expect(ambiguous.errors).toHaveLength(4);
});

it('leaves inconsistent currency, amount, direction and date in review without creating a transfer', async () => {
  for (const invalid of [
    fxIn.replace('10,USD', '9.99,USD'),
    fxIn.replace('10,USD', '10,EUR'),
    fxIn.replace('10,USD', '-10,USD'),
    fxIn.replace('850,INR', '850,USD'),
    fxIn.replace('04-12', '04-13'),
    fxIn.replace("'Wallet'", "'Elsewhere'"),
  ]) {
    const parsed = await parseMonefyCsv([header, fxOut, invalid].join('\n'));
    expect(parsed.monefy.transfers).toEqual([]);
    expect(parsed.rows).toEqual([]);
    expect(parsed.errors).toHaveLength(2);
  }
});
