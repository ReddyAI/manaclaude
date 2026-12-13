import { beforeEach, expect, it } from 'vitest';
import { removeImportFile } from '../src/imports/cleanup';
import { commitImport, getImport, listImports, previewImport } from '../src/imports/service';
import { updateSettings } from '../src/services/settings';
import { fakeAi } from './fakes';
import { addAccount, db, file, freshDb, testEnv } from './helpers';

beforeEach(freshDb);
const pdf = file('%PDF-1.4 invented file A', 'first.pdf');
const first = { date: '2026-09-20', description: 'Books', debit: '5.25' };
const second = { date: '2026-09-21', description: 'Tea', debit: '2.50' };
const statement = {
  currency: 'USD',
  openingBalance: '100.00',
  closingBalance: '92.25',
  transactions: [first, second],
};
const reordered = { ...statement, transactions: [second, first] };

it('reuses the full ordered PDF reading across file names, dates and destinations, while rebuilding duplicate decisions', async () => {
  const a = await addAccount({ type: 'checking' });
  const b = await addAccount({ type: 'savings' });
  const ai = fakeAi({ statement });
  const filtered = await previewImport(
    testEnv,
    { ...pdf, accountId: a.id, fromDate: '2026-09-21' },
    ai.deps,
  );
  expect(filtered.rows).toMatchObject([{ line: 2, rawName: 'Tea', accountId: a.id }]);
  expect(ai.calls).toHaveLength(1);
  const other = fakeAi({ statement: reordered });
  const full = await previewImport(
    testEnv,
    { ...pdf, fileName: 'renamed.pdf', accountId: b.id },
    other.deps,
  );
  expect(full.importId).not.toBe(filtered.importId);
  expect(full.rows).toMatchObject([
    { line: 1, rawName: 'Books', accountId: b.id },
    { line: 2, rawName: 'Tea', accountId: b.id },
  ]);
  expect(full.statementCheck).toMatchObject({ balances: true, computedClosing: 9225 });
  expect((await getImport(db, filtered.importId)).preview?.rows).toEqual(filtered.rows);
  await removeImportFile(testEnv, filtered.importId, 'discard');
  await commitImport(testEnv, full.importId, { skipLines: [2] });
  const again = await previewImport(testEnv, { ...pdf, accountId: b.id }, other.deps);
  expect(again.rows).toMatchObject([
    { line: 1, decision: 'already_imported' },
    { line: 2, decision: 'new' },
  ]);
  expect(other.calls).toHaveLength(0);
  const newBytes = file('%PDF-1.4 invented file B', pdf.fileName);
  expect(
    (await previewImport(testEnv, { ...newBytes, accountId: a.id }, other.deps)).rows[0]?.rawName,
  ).toBe('Tea');
  expect(other.calls).toHaveLength(1);
});

it('rechecks explicit currency, disabled AI and the current fallback without reusing destination data', async () => {
  const a = await addAccount({ type: 'checking', currency: 'INR' });
  const ai = fakeAi({ statement });
  await previewImport(testEnv, pdf, ai.deps);
  await expect(previewImport(testEnv, { ...pdf, accountId: a.id }, ai.deps)).rejects.toMatchObject({
    code: 'import_currency_mismatch',
  });
  expect((await listImports(db)).imports).toHaveLength(1);
  const other = file('%PDF-1.4 no currency', 'units.pdf');
  const missing = fakeAi({ statement: { transactions: [{ ...first, date: '04/05/2026' }] } });
  await previewImport(testEnv, { ...other, currency: 'USD' }, missing.deps);
  const again = await previewImport(testEnv, { ...other, accountId: a.id }, missing.deps);
  expect(again.rows).toMatchObject([{ line: 1, currency: 'INR', date: '2026-05-04' }]);
  expect(missing.calls).toHaveLength(1);
  await updateSettings(db, { aiEnabled: false });
  await expect(previewImport(testEnv, pdf, ai.deps)).rejects.toMatchObject({ code: 'ai_disabled' });
  expect(ai.calls).toHaveLength(1);
});

it('does not retain failed or empty readings or reuse a reading after the last copy is discarded', async () => {
  const invalid = fakeAi();
  invalid.client.complete = async () => '{bad json';
  await expect(previewImport(testEnv, pdf, invalid.deps)).rejects.toMatchObject({
    code: 'unreadable_file',
  });
  const empty = await previewImport(testEnv, pdf, fakeAi().deps);
  expect(empty.rows).toEqual([]);
  const ai = fakeAi({ statement: { ...statement, accountMask: 'INVENTED-MASK' } });
  const result = await previewImport(testEnv, pdf, ai.deps);
  expect(ai.calls).toHaveLength(1);
  const saved = await db
    .prepare('SELECT pdf_reading FROM imports WHERE id = ?')
    .bind(result.importId)
    .first<string>('pdf_reading');
  expect(saved).toContain('Books');
  expect(saved).not.toContain('INVENTED-MASK');
  await removeImportFile(testEnv, result.importId, 'discard');
  const fresh = fakeAi({ statement: reordered });
  expect((await previewImport(testEnv, pdf, fresh.deps)).rows[0]?.rawName).toBe('Tea');
  expect(fresh.calls).toHaveLength(1);
});

it('uses the winning reading for overlapping first uploads and removes any abandoned vault copy', async () => {
  const before = (await testEnv.FILES.list()).objects.length;
  const slow = fakeAi();
  const winner = fakeAi({ statement });
  slow.client.complete = async () => {
    await previewImport(testEnv, pdf, winner.deps);
    return JSON.stringify(reordered);
  };
  const later = await previewImport(testEnv, pdf, slow.deps);
  expect(later.rows.map((r) => r.rawName)).toEqual(['Books', 'Tea']);
  expect((await listImports(db)).imports).toHaveLength(2);
  expect((await testEnv.FILES.list()).objects).toHaveLength(before + 2);
});
