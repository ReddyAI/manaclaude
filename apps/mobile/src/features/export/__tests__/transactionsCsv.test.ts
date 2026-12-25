import { createSampleData } from '@manaclaude/shared/sample';
import { buildLookups } from '../../../data/selectors';
import { countedFor } from '../../transactions/filters';
import { applySplit } from '../../transactions/receiptSplit';
import { transactionsCsv } from '../transactionsCsv';

const base = createSampleData();
const lookups = buildLookups(base);

const plain = base.transactions.find(
  (t) =>
    t.amount < -2000 &&
    t.currency === 'USD' &&
    t.kind === 'regular' &&
    !t.pending &&
    !t.isSplitParent &&
    !t.splitParentId &&
    !t.transferLinkId &&
    t.categoryId,
)!;

/** The lines of a file as cells; no cell in these tests holds a comma or a new line. */
const cells = (text: string) =>
  text
    .replace('\uFEFF', '')
    .trimEnd()
    .split('\r\n')
    .map((l) => l.split(','));

describe('transactions as a spreadsheet', () => {
  it('has one line per transaction, with exact amounts and names instead of ids', () => {
    const [header, row] = cells(transactionsCsv([plain], base, lookups, 'USD'));
    const at = (name: string) => row![header!.indexOf(name)];
    expect(at('Date')).toBe(plain.date);
    expect(at('Name')).toBe(plain.name);
    expect(at('Amount')).toBe((plain.amount / 100).toFixed(2));
    expect(at('Amount in USD')).toBe(at('Amount'));
    expect(at('Category')).toBe(lookups.categoriesById.get(plain.categoryId!)!.name);
    expect(at('Account')).toBe(lookups.accountsById.get(plain.accountId)!.name);
    expect(row).toHaveLength(header!.length);
  });

  it("turns another currency into the report currency at the day's rate", () => {
    const rupees = base.transactions.find((t) => t.currency === 'INR' && !t.isSplitParent)!;
    const [header, row] = cells(transactionsCsv([rupees], base, lookups, 'USD'));
    const converted = Number(row![header!.indexOf('Amount in USD')]);
    expect(row![header!.indexOf('Currency')]).toBe('INR');
    expect(Math.abs(converted)).toBeGreaterThan(0);
    expect(Math.abs(converted)).toBeLessThan(Math.abs(rupees.amount / 100));
  });

  it('puts a split in as its parts, which add up to it', () => {
    const third = Math.trunc(plain.amount / 3);
    const { data } = applySplit(
      base,
      plain.id,
      [
        { amount: third, categoryId: plain.categoryId },
        { amount: plain.amount - third, categoryId: null },
      ],
      'test',
      '2026-11-05T12:00:00.000Z',
    );
    const l = buildLookups(data);
    const whole = data.transactions.find((t) => t.id === plain.id)!;
    const rows = countedFor([whole], data.transactions, l);
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, t) => sum + t.amount, 0)).toBe(plain.amount);
    expect(cells(transactionsCsv([whole, ...rows], data, l, 'USD'))).toHaveLength(3);
  });

  it('puts both sides of a linked transfer in', () => {
    const link = base.transferLinks.find(
      (x) => x.status !== 'rejected' && x.status !== 'suggested',
    )!;
    const out = lookups.transactionsById.get(link.outTransactionId)!;
    const rows = countedFor([out], base.transactions, lookups);
    expect(rows.map((t) => t.id).sort()).toEqual(
      [link.outTransactionId, link.inTransactionId].sort(),
    );
  });
});
