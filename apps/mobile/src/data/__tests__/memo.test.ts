import { sameData } from '../memo';
import { buildLookups } from '../selectors';
import { getFinance } from '../store';

describe('sameData', () => {
  it('compares plain data by what it says', () => {
    expect(sameData({ a: [1, { b: null }] }, { a: [1, { b: null }] })).toBe(true);
    expect(sameData([], [])).toBe(true);
    expect(sameData({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameData([1, 2], [1])).toBe(false);
    expect(sameData({ a: undefined }, { b: undefined })).toBe(false);
    expect(sameData({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameData([], {})).toBe(false);
    expect(sameData(null, {})).toBe(false);
  });

  it('never calls two maps or sets the same, since it does not look inside them', () => {
    const map = new Map([['a', 1]]);
    expect(sameData(map, map)).toBe(true);
    expect(sameData(map, new Map([['b', 2]]))).toBe(false);
    expect(sameData({ s: new Set([1]) }, { s: new Set([1]) })).toBe(false);
  });
});

describe('lookups', () => {
  it('keeps the maps a change did not touch', () => {
    const before = getFinance();
    const [first, ...rest] = before.transactions;
    const after = { ...before, transactions: [{ ...first!, name: 'Corner shop' }, ...rest] };
    const [a, b] = [buildLookups(before), buildLookups(after)];
    expect(b.categoriesById).toBe(a.categoriesById);
    expect(b.accountsById).toBe(a.accountsById);
    expect(b.transactionsById.get(first!.id)?.name).toBe('Corner shop');
    expect(a.transactionsById.get(first!.id)?.name).toBe(first!.name);
  });
});
