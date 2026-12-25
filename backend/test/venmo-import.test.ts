import { beforeEach, describe, expect, it } from 'vitest';
import type {
  Account,
  ImportCommitResult,
  ImportPreview,
  ImportUndoResult,
} from '@manaclaude/shared';
import { runCategorization } from '../src/ai/jobs/categorize';
import { selectAll } from '../src/db/table';
import { accountsTable, transferLinksTable } from '../src/db/tables';
import { runTransferMatcher } from '../src/services/matcher';
import { fakeAi } from './fakes';
import { addAccount, addTxn, allTxns, db, freshDb, spending, testEnv } from './helpers';
import { client, upload } from './worker';

beforeEach(freshDb);

const NOW = new Date('2026-12-02T12:00:00.000Z');
const COLUMNS = [
  '',
  'ID',
  'Datetime',
  'Type',
  'Status',
  'Note',
  'From',
  'To',
  'Amount (total)',
  'Amount (fee)',
  'Funding Source',
  'Destination',
  'Beginning Balance',
  'Ending Balance',
] as const;
type Cells = Partial<Record<(typeof COLUMNS)[number], string>>;
const ME = 'Sam Sample';
const CARD = 'Sample Bank Visa Debit *4321';

/** One line of the statement: a payment to Priya at midday unless it says otherwise. */
const line = (id: number, date: string, total: string, more: Cells = {}): Cells => ({
  ID: String(4_000_000_000_000 + id),
  Datetime: `${date}T18:00:00`,
  Type: 'Payment',
  Status: 'Complete',
  Note: 'Pizza night',
  From: ME,
  To: 'Priya Nair',
  'Amount (total)': total,
  'Funding Source': 'Venmo balance',
  ...more,
});
const byBank = { 'Funding Source': CARD };
const cashOut = (id: number, date: string, total: string, more: Cells = {}) =>
  line(id, date, total, {
    Type: 'Standard Transfer',
    Status: 'Issued',
    Note: '',
    From: '',
    To: '',
    'Funding Source': '',
    Destination: 'Sample Bank Checking *4321',
    ...more,
  });

function statement(lines: Cells[], balances?: [string, string]): string {
  const all = balances
    ? [{ 'Beginning Balance': balances[0] }, ...lines, { 'Ending Balance': balances[1] }]
    : lines;
  return [
    'Account Statement - (@sam-sample)',
    'Account Activity',
    COLUMNS.join(','),
    ...all.map((cells: Cells) => COLUMNS.map((c) => cells[c] ?? '').join(',')),
  ].join('\n');
}

const api = () => client({ now: () => NOW }).api;

async function preview(text: string, fields: Record<string, string> = {}): Promise<ImportPreview> {
  const res = await api()<{ preview: ImportPreview }>(
    'POST',
    '/v1/imports',
    upload(fields, text, 'VenmoStatement_November_2026.csv'),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.preview;
}

const save = (importId: string, body: object = {}) =>
  api()<ImportCommitResult & { error?: string }>('POST', `/v1/imports/${importId}/commit`, body);
const undo = (importId: string) =>
  api()<ImportUndoResult>('DELETE', `/v1/imports/${importId}/transactions`);

async function saved(text: string, fields?: Record<string, string>) {
  const p = await preview(text, fields);
  const res = await save(p.importId);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { preview: p, result: res.body };
}

const accounts = () => selectAll(db, accountsTable, '', [], 'name');
const venmo = async (): Promise<Account> => (await accounts()).find((a) => a.name === 'Venmo')!;
/** What is stored, as [name, amount, kind]. */
const list = async () => (await allTxns()).map((t) => [t.name, t.amount, t.kind]);

describe('a Venmo statement', () => {
  it('becomes an account of its own, with its closing balance', async () => {
    const text = statement(
      [
        line(1, '2026-11-03', '- $23.40'),
        line(2, '2026-11-05', '+ $15.00', { From: 'Alex Kim', To: ME, Note: 'Gas' }),
        cashOut(3, '2026-11-09', '- $20.00', { 'Amount (fee)': '$0.35' }),
      ],
      ['$50.00', '$21.60'],
    );
    const p = await preview(text);
    expect(p).toMatchObject({
      sourceFormat: 'venmo',
      status: 'preview',
      csv: null,
      periodStart: '2026-11-03',
      periodEnd: '2026-11-09',
      statementCheck: { balances: true },
      accountsToCreate: [{ name: 'Venmo', type: 'checking' }],
    });
    expect(p.rows.map((r) => [r.name, r.amount, r.decision])).toEqual([
      ['Priya Nair', -2340, 'needs_account'],
      ['Alex Kim', 1500, 'needs_account'],
      ['Transfer to Sample Bank Checking *4321', -1965, 'needs_account'],
    ]);

    const res = await save(p.importId);
    expect(res.body).toMatchObject({ added: 3, matched: 0, skipped: 0 });
    expect(res.body.transactionIds).toHaveLength(3);
    expect(await venmo()).toMatchObject({
      type: 'checking',
      balance: 2160,
      balanceAsOf: '2026-11-09T12:00:00.000Z',
    });
    const stored = await allTxns();
    expect(stored.map((t) => [t.name, t.rawName, t.amount, t.notes, t.categoryId])).toEqual([
      ['Priya Nair', 'Venmo to Priya Nair', -2340, 'Pizza night', null],
      ['Alex Kim', 'Venmo from Alex Kim', 1500, 'Gas', null],
      [
        'Transfer to Sample Bank Checking *4321',
        'Venmo Standard Transfer to Sample Bank Checking *4321',
        -1965,
        null,
        null,
      ],
      ['Venmo fee', 'Venmo fee', -35, null, 'cat_fees'],
    ]);
    // The transfer is your own money: only the payment and the fee are spending.
    expect((await spending('2026-11-01', '2026-11-30')).spending).toBe(2375);

    // The same file again has nothing new.
    const again = await preview(text);
    expect(again.rows.every((r) => r.decision === 'already_imported')).toBe(true);
    expect(again.accountsToCreate).toEqual([]);

    expect((await undo(p.importId)).body).toEqual({ removed: 3 });
    expect(await allTxns()).toEqual([]);
  });

  it('is found again after you rename the account', async () => {
    await saved(statement([line(1, '2026-10-03', '- $23.40')]));
    const account = await venmo();
    await api()('PATCH', `/v1/accounts/${account.id}`, { name: 'Friends money' });
    const { preview: p, result } = await saved(statement([line(2, '2026-11-03', '- $5.00')]));
    expect(p.accountsToCreate).toEqual([]);
    expect(result).toMatchObject({ added: 1, accountsCreated: [] });
    expect((await allTxns()).map((t) => t.accountId)).toEqual([account.id, account.id]);
  });

  it('uses the day it was where you are', async () => {
    const late = statement([line(1, '2026-11-03', '- $5.00', { Datetime: '2026-12-01T03:30:00' })]);
    expect((await preview(late)).rows[0]!.date).toBe('2026-12-01');
    expect((await preview(late, { timeZone: 'America/Chicago' })).rows[0]!.date).toBe('2026-11-30');
  });

  it('takes no column choices', async () => {
    const res = await api()<{ message: string }>(
      'POST',
      '/v1/imports',
      upload({ skipRows: '1' }, statement([line(1, '2026-11-03', '- $5.00')]), 'venmo.csv'),
    );
    expect(res.status).toBe(400);
    expect(res.body.message).toContain("Venmo's columns are fixed");
  });

  it('never asks whether two payments of the same amount are one', async () => {
    await saved(statement([line(1, '2026-11-03', '- $5.00')]));
    const { preview: p, result } = await saved(statement([line(2, '2026-11-04', '- $5.00')]));
    expect(p.duplicateCandidates).toEqual([]);
    expect(result).toMatchObject({ added: 1 });
  });
});

describe('a payment your bank lists too', () => {
  const bankLine = (bank: Account, date: string, amount = -2340, more = {}) =>
    addTxn(bank, {
      date,
      amount,
      rawName: 'VENMO PAYMENT 1029384',
      source: 'connector',
      externalId: `bank-${date}-${amount}`,
      ...more,
    });

  it("puts the name and the note on the bank's own line", async () => {
    const bank = await addAccount({ type: 'checking' });
    const kept = await bankLine(bank, '2026-11-04', -2340, {
      categoryId: 'cat_dining',
      notes: 'My own note',
    });
    const text = statement([line(1, '2026-11-03', '- $23.40', byBank)]);
    const p = await preview(text);
    expect(p.accountsToCreate).toEqual([]);
    expect(p.rows).toMatchObject([
      {
        decision: 'existing',
        matchedTransactionId: kept.id,
        paidWith: CARD,
        bankLine: { accountId: bank.id, name: kept.name, date: '2026-11-04' },
      },
    ]);

    const res = await save(p.importId);
    expect(res.body).toMatchObject({ added: 0, matched: 1, bankLinesNamed: 1 });
    expect((await accounts()).map((a) => a.id)).toEqual([bank.id]);
    expect(await allTxns()).toMatchObject([
      {
        id: kept.id,
        name: 'Priya Nair',
        rawName: 'VENMO PAYMENT 1029384',
        notes: 'My own note\n\nPizza night',
        categoryId: 'cat_dining',
        externalId: kept.externalId,
        // So the next sync leaves them alone.
        userEditedFields: ['name', 'notes'],
      },
    ]);
    expect((await spending('2026-11-01', '2026-11-30')).spending).toBe(2340);

    // Known from then on, in this file and in another one.
    expect((await preview(text)).rows).toMatchObject([
      { decision: 'already_imported', matchedTransactionId: kept.id },
    ]);

    expect((await undo(p.importId)).body).toEqual({
      removed: 0,
      metadataRestored: 1,
      metadataKept: 0,
    });
    const [back] = await allTxns();
    expect({ ...back, updatedAt: kept.updatedAt }).toEqual(kept);
    expect((await preview(text)).rows[0]!.decision).toBe('existing');
  });

  it('keeps a name you typed, and what you changed after the import', async () => {
    const bank = await addAccount({ type: 'checking' });
    await bankLine(bank, '2026-11-04', -2340, { name: 'Pizza club', userEditedFields: ['name'] });
    const { preview: p } = await saved(statement([line(1, '2026-11-03', '- $23.40', byBank)]));
    const [t] = await allTxns();
    expect(t).toMatchObject({ name: 'Pizza club', notes: 'Pizza night' });

    // A category given since doesn't stand in the way of the undo.
    await api()('PATCH', `/v1/transactions/${t!.id}`, { categoryId: 'cat_groceries' });
    expect((await undo(p.importId)).body).toMatchObject({ metadataRestored: 1 });
    expect((await allTxns())[0]).toMatchObject({
      name: 'Pizza club',
      notes: null,
      categoryId: 'cat_groceries',
      userEditedFields: ['name', 'categoryId'],
    });
  });

  it('leaves the line as it is when you changed the note after the import', async () => {
    const bank = await addAccount({ type: 'checking' });
    await bankLine(bank, '2026-11-04');
    const { preview: p } = await saved(statement([line(1, '2026-11-03', '- $23.40', byBank)]));
    const [t] = await allTxns();
    await api()('PATCH', `/v1/transactions/${t!.id}`, { notes: 'Pizza, and drinks' });
    expect((await undo(p.importId)).body).toMatchObject({ metadataRestored: 0, metadataKept: 1 });
    expect((await allTxns())[0]).toMatchObject({ name: 'Priya Nair', notes: 'Pizza, and drinks' });
  });

  it('pairs several of one amount in the order of their days', async () => {
    const bank = await addAccount({ type: 'checking' });
    const second = await bankLine(bank, '2026-11-12');
    const first = await bankLine(bank, '2026-11-10');
    const p = await preview(
      statement([
        line(2, '2026-11-11', '- $23.40', { ...byBank, To: 'Dev Rao' }),
        line(1, '2026-11-09', '- $23.40', byBank),
      ]),
    );
    expect(p.rows.map((r) => [r.name, r.matchedTransactionId])).toEqual([
      ['Dev Rao', second.id],
      ['Priya Nair', first.id],
    ]);
  });

  it('takes only a free line of Venmo, for the same amount, within days', async () => {
    const bank = await addAccount({ type: 'checking' });
    const other = await addAccount({ type: 'savings' });
    // Already one side of a transfer.
    await bankLine(bank, '2026-11-03');
    await addTxn(other, { date: '2026-11-03', amount: 2340, rawName: 'TRANSFER' });
    expect(await runTransferMatcher(db)).toMatchObject({ linked: 1 });
    await bankLine(bank, '2026-11-20');
    await bankLine(bank, '2026-11-04', -2341);
    await addTxn(bank, { date: '2026-11-04', amount: -2340, rawName: 'PIZZA PLACE' });
    const p = await preview(statement([line(1, '2026-11-03', '- $23.40', byBank)]));
    expect(p.rows).toMatchObject([{ decision: 'needs_account', matchedTransactionId: null }]);
  });

  it('asks for a new preview when the line is gone by the time you save', async () => {
    const bank = await addAccount({ type: 'checking' });
    const t = await bankLine(bank, '2026-11-04');
    const p = await preview(statement([line(1, '2026-11-03', '- $23.40', byBank)]));
    await db.prepare('DELETE FROM transactions WHERE id = ?').bind(t.id).run();
    const res = await save(p.importId);
    expect(res.status).toBe(409);
    expect(await allTxns()).toEqual([]);
  });

  it('can be left out of the save', async () => {
    const bank = await addAccount({ type: 'checking' });
    const kept = await bankLine(bank, '2026-11-04');
    const p = await preview(
      statement([line(1, '2026-11-03', '- $23.40', byBank), line(2, '2026-11-05', '- $4.00')]),
    );
    const res = await save(p.importId, { skipLines: [p.rows[0]!.line] });
    expect(res.body).toMatchObject({ added: 1, matched: 0, skipped: 1 });
    expect((await allTxns())[0]).toEqual(kept);
  });

  it('waits for the bank when its line is not there yet', async () => {
    const bank = await addAccount({ type: 'checking' });
    const { result } = await saved(
      statement([
        line(1, '2026-11-03', '- $23.40', byBank),
        line(2, '2026-11-04', '- $23.40', { ...byBank, To: 'Dev Rao' }),
      ]),
    );
    expect(result).toMatchObject({ added: 2, matched: 0 });
    // The payment, and the money that came from the bank for it.
    expect(await list()).toEqual([
      ['Priya Nair', -2340, 'regular'],
      [`Transfer from ${CARD}`, 2340, 'transfer'],
      ['Dev Rao', -2340, 'regular'],
      [`Transfer from ${CARD}`, 2340, 'transfer'],
    ]);
    expect((await spending('2026-11-01', '2026-11-30')).spending).toBe(4680);

    // Both lines arrive, of one amount and days apart. Each takes its transfer.
    await bankLine(bank, '2026-11-05');
    await bankLine(bank, '2026-11-06');
    expect(await runTransferMatcher(db)).toEqual({ linked: 2, suggested: 0 });
    const links = await selectAll(db, transferLinksTable);
    expect(links.map((l) => [l.status, l.kind])).toEqual([
      ['auto', 'transfer'],
      ['auto', 'transfer'],
    ]);
    expect((await spending('2026-11-01', '2026-11-30')).spending).toBe(4680);
  });
});

describe('transfers', () => {
  it("links money you moved to the bank's line for it", async () => {
    const bank = await addAccount({ type: 'checking' });
    // Another amount like it on its own list, which has nothing to do with Venmo.
    await addTxn(bank, { date: '2026-11-10', amount: 2000, rawName: 'MOBILE DEPOSIT' });
    const arrived = await addTxn(bank, {
      date: '2026-11-11',
      amount: 2000,
      rawName: 'VENMO CASHOUT 5551234',
    });
    const { result } = await saved(statement([cashOut(1, '2026-11-09', '- $20.00')]));
    expect(result).toMatchObject({ added: 1, linked: 1, suggested: 0 });
    const [link] = await selectAll(db, transferLinksTable);
    expect(link).toMatchObject({ inTransactionId: arrived.id, status: 'auto' });
  });

  it('never takes a payment to a person for one', async () => {
    const bank = await addAccount({ type: 'checking' });
    await addTxn(bank, { date: '2026-11-04', amount: 2340, rawName: 'TRANSFER FROM SOMEWHERE' });
    const { result } = await saved(statement([line(1, '2026-11-03', '- $23.40')]));
    expect(result).toMatchObject({ added: 1, linked: 0, suggested: 0 });
  });
});

describe('the closing balance', () => {
  const november = statement([line(1, '2026-11-03', '- $20.00')], ['$50.00', '$30.00']);

  it('brings an account you keep by hand up to date, and goes back on undo', async () => {
    const mine = await addAccount({
      type: 'checking',
      name: 'Venmo',
      balance: 9_900,
      balanceAsOf: '2026-10-31T12:00:00.000Z',
    });
    const p = await preview(november);
    const balance = { accountId: mine.id, amount: 3000, currency: 'USD', date: '2026-11-03' };
    expect(p.balance).toEqual(balance);
    await save(p.importId);
    expect(await venmo()).toMatchObject({
      balance: 3000,
      balanceAsOf: '2026-11-03T12:00:00.000Z',
    });

    // An older month says nothing about today.
    const october = statement([line(9, '2026-10-20', '- $1.00')], ['$51.00', '$50.00']);
    expect((await saved(october)).preview.balance).toBeUndefined();
    expect((await venmo()).balance).toBe(3000);

    await undo(p.importId);
    expect(await venmo()).toMatchObject({ balance: 9900, balanceAsOf: mine.balanceAsOf });
  });

  it('stays as you set it after the import', async () => {
    await addAccount({ type: 'checking', name: 'Venmo', balance: 9_900 });
    const { preview: p } = await saved(november);
    const { id } = await venmo();
    await db.prepare('UPDATE accounts SET balance = 1 WHERE id = ?').bind(id).run();
    await undo(p.importId);
    expect((await venmo()).balance).toBe(1);
  });

  it('is left alone when the statement does not add up', async () => {
    await addAccount({ type: 'checking', name: 'Venmo', balance: 9_900 });
    const off = statement([line(1, '2026-11-03', '- $20.00')], ['$50.00', '$99.00']);
    const { preview: p } = await saved(off);
    expect(p.balance).toBeUndefined();
    expect((await venmo()).balance).toBe(9_900);
  });
});

it('sorts a payment by its note', async () => {
  const bank = await addAccount({ type: 'checking' });
  const paid = await addTxn(bank, {
    date: '2026-11-04',
    amount: -2340,
    rawName: 'VENMO PAYMENT 1029384',
  });
  await saved(
    statement([
      line(1, '2026-11-03', '- $23.40', byBank),
      line(2, '2026-11-05', '- $40.00', { Note: 'Vet bill for Miso', To: 'Dev Rao' }),
    ]),
  );
  const vet = (await allTxns()).find((t) => t.name === 'Dev Rao')!;
  const ai = fakeAi({
    categorize: {
      [paid.id]: { category: 'Restaurants', confidence: 0.9 },
      [vet.id]: { category: 'Shopping', confidence: 0.8 },
    },
  });
  await runCategorization(testEnv, {}, ai.deps);
  const { prompt } = ai.calls[0]!;
  expect(prompt).toContain('| VENMO PAYMENT 1029384 | -23.40 USD | Priya Nair: Pizza night');
  expect(prompt).toContain('| Venmo to Dev Rao | -40.00 USD | Vet bill for Miso');

  // Next time it may be for something else, so correcting it teaches nothing about the person.
  await api()('PATCH', `/v1/transactions/${vet.id}`, { categoryId: 'cat_household' });
  const learned = await db
    .prepare(
      `SELECT (SELECT count(*) FROM rules) AS rules, (SELECT count(*) FROM ai_examples) AS examples`,
    )
    .first();
  expect(learned).toEqual({ rules: 0, examples: 0 });
});
