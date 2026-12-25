import { describe, expect, it } from 'vitest';
import {
  billCharges,
  billFromCharges,
  billsNow,
  editedBill,
  forgetMatch,
  tieCharge,
  untieCharge,
  whyNotCharge,
  type RecurringItem,
  type Transaction,
} from '../src';
import { txn } from './fixtures';

/** Which charges a bill has had, and what it looks like after them. Invented data only. */

const NOW = '2026-11-02T10:00:00.000Z';

function bill(patch: Partial<RecurringItem> = {}): RecurringItem {
  return {
    id: 'rec_films',
    name: 'Streamflix.com',
    merchantId: null,
    categoryId: null,
    accountId: 'acc_card',
    kind: 'subscription',
    frequency: 'monthly',
    expectedAmount: -1_549,
    currency: 'USD',
    isVariable: false,
    nextDueDate: '2026-11-12',
    lastDate: '2026-10-12',
    status: 'active',
    decision: null,
    priceHistory: [{ date: '2026-10-12', amount: -1_549 }],
    detectedBy: 'rule',
    aiConfidence: 0.9,
    ...patch,
  };
}

const charge = (date: string, amount: number, patch: Partial<Transaction> = {}): Transaction =>
  txn({
    accountId: 'acc_card',
    date,
    amount,
    rawName: 'STREAMFLIX.COM',
    name: patch.rawName ?? 'STREAMFLIX.COM',
    ...patch,
  });
const newestFirst = (list: Transaction[]) => [...list].sort((a, b) => b.date.localeCompare(a.date));
const ids = (list: readonly Transaction[] | undefined) => (list ?? []).map((t) => t.id);

describe('which charges a bill has had', () => {
  it('takes the tied ones, and newer ones of the same shop, account and price', () => {
    const tied = charge('2026-10-12', -1_549, { recurringId: 'rec_films' });
    const fresh = charge('2026-11-12', -1_699);
    const list = newestFirst([
      tied,
      fresh,
      charge('2026-11-13', -9_900),
      charge('2026-11-12', 1_549),
      charge('2026-11-12', -1_549, { accountId: 'acc_other' }),
      charge('2026-11-12', -1_549, { currency: 'INR' }),
      charge('2026-11-12', -1_549, { rawName: 'BURGER BARN' }),
      // You said it is part of no bill.
      charge('2026-11-12', -1_549, { userEditedFields: ['recurringId'] }),
      charge('2026-11-12', -775, { splitParentId: tied.id, recurringId: 'rec_films' }),
    ]);
    expect(ids(billCharges([bill()], list).get('rec_films'))).toEqual([fresh.id, tied.id]);
  });

  it('knows a renamed bill by its charges', () => {
    const tied = charge('2026-10-12', -1_549, { recurringId: 'rec_films' });
    const fresh = charge('2026-11-12', -1_549);
    expect(
      ids(billCharges([bill({ name: 'Films' })], newestFirst([tied, fresh])).get('rec_films')),
    ).toEqual([fresh.id, tied.id]);
  });

  it('takes names you tied from any account, at any price or about one', () => {
    const a = charge('2026-11-01', -299, { rawName: 'APPLE.COM/BILL', accountId: 'acc_other' });
    const b = charge('2026-11-02', -1_499, { rawName: 'APPLE.COM/BILL' });
    const list = newestFirst([a, b]);
    const about = bill({ matches: [{ name: 'apple com bill', about: -299 }] });
    expect(ids(billCharges([about], list).get('rec_films'))).toEqual([a.id]);
    const any = bill({ matches: [{ name: 'apple com bill' }] });
    expect(ids(billCharges([any], list).get('rec_films'))).toEqual([b.id, a.id]);
  });

  it('finds the first charge of one added by hand by the words of its name', () => {
    const mine = bill({ name: 'Streamflix', detectedBy: 'user', lastDate: null, priceHistory: [] });
    const first = charge('2026-11-12', -1_549, { rawName: 'STREAMFLIX.COM 866-555' });
    expect(ids(billCharges([mine], [first]).get('rec_films'))).toEqual([first.id]);
    const dear = charge('2026-11-12', -9_900, { rawName: 'STREAMFLIX.COM 866-555' });
    expect(billCharges([mine], [dear]).size).toBe(0);
  });

  it('allows a bill that changes a third to three times the usual', () => {
    const power = bill({ isVariable: true, expectedAmount: -9_000 });
    const list = newestFirst([
      charge('2026-11-01', -3_000),
      charge('2026-11-02', -27_000),
      charge('2026-11-03', -2_999),
      charge('2026-11-04', -27_001),
    ]);
    expect(billCharges([power], list).get('rec_films')).toHaveLength(2);
  });
});

describe('a bill after its charges', () => {
  it('goes by one charged since the backend last looked, and leaves the others alone', () => {
    const items = [bill(), bill({ id: 'rec_gym', name: 'Gym' })];
    const tied = charge('2026-10-12', -1_549, { recurringId: 'rec_films' });
    expect(billsNow(items, billCharges(items, [tied]))).toBe(items);
    const list = newestFirst([tied, charge('2026-11-12', -1_699)]);
    const [films, gym] = billsNow(items, billCharges(items, list));
    expect(films).toMatchObject({
      lastDate: '2026-11-12',
      nextDueDate: '2026-12-12',
      expectedAmount: -1_699,
      priceHistory: [
        { date: '2026-10-12', amount: -1_549 },
        { date: '2026-11-12', amount: -1_699 },
      ],
    });
    expect(gym).toBe(items[1]);
  });

  it('keeps what you set until the next charge, and how often it comes for good', () => {
    const last = charge('2026-10-12', -1_549, { recurringId: 'rec_films' });
    const set = editedBill(
      bill(),
      { frequency: 'quarterly', expectedAmount: -1_999, isVariable: true },
      [last],
      '2026-11-02',
    );
    // How often moves the next date with it.
    expect(set.nextDueDate).toBe('2027-01-12');
    expect(set.edits?.map((e) => e.field)).toEqual(['frequency', 'expectedAmount', 'isVariable']);
    expect(billFromCharges(set, [last])).toMatchObject({
      expectedAmount: -1_999,
      nextDueDate: '2027-01-12',
      edits: set.edits,
    });
    const next = charge('2027-01-12', -1_799);
    expect(billFromCharges(set, [last, next])).toMatchObject({
      expectedAmount: -1_799,
      nextDueDate: '2027-04-12',
      frequency: 'quarterly',
      isVariable: true,
      edits: [
        { field: 'frequency', on: '2026-11-02' },
        { field: 'isVariable', on: '2026-11-02' },
      ],
    });
  });

  it('keeps a next date you picked when only how often changes', () => {
    const picked = editedBill(bill(), { nextDueDate: '2026-11-20' }, [], '2026-11-02');
    expect(editedBill(picked, { frequency: 'quarterly' }, [], '2026-11-03').nextDueDate).toBe(
      '2026-11-20',
    );
  });

  it("remembers the bank's name when the bill's own name or account changes", () => {
    const last = charge('2026-10-12', -1_549, { rawName: 'STREAMFLIX.COM' });
    expect(editedBill(bill(), { name: 'Films' }, [last], '2026-11-02').matches).toEqual([
      { name: 'streamflix com' },
    ]);
    expect(editedBill(bill(), { accountId: 'acc_other' }, [], '2026-11-02').matches).toEqual([
      { name: 'streamflix com' },
    ]);
    expect(editedBill(bill(), { decision: 'keep' }, [last], '2026-11-02')).toEqual(
      bill({ decision: 'keep' }),
    );
    // One you added yourself has no name of the bank's before its first charge.
    const mine = bill({ detectedBy: 'user', lastDate: null });
    expect(editedBill(mine, { name: 'Films' }, [], '2026-11-02').matches).toBeUndefined();
  });

  it('lets a rule for one price follow it', () => {
    const cloud = bill({
      expectedAmount: -299,
      matches: [{ name: 'apple com bill', about: -299 }, { name: 'icloud' }],
    });
    const raised = charge('2026-11-12', -349, { rawName: 'APPLE.COM/BILL' });
    expect(billFromCharges(cloud, [raised]).matches).toEqual([
      { name: 'apple com bill', about: -349 },
      { name: 'icloud' },
    ]);
    const other = charge('2026-11-12', -299, { rawName: 'ICLOUD' });
    expect(billFromCharges(cloud, [other]).matches).toEqual(cloud.matches);
  });

  it('starts over when its last charge is taken off', () => {
    const only = charge('2026-10-12', -1_549, { recurringId: 'rec_films' });
    const change = untieCharge(bill(), only, [only], NOW);
    expect(change.recurring).toMatchObject({ lastDate: null, priceHistory: [] });
    expect(change.transactions).toMatchObject([
      { id: only.id, recurringId: null, userEditedFields: ['recurringId'], updatedAt: NOW },
    ]);
  });
});

describe('tying charges by hand', () => {
  const tied = () => charge('2026-10-12', -1_549, { recurringId: 'rec_films' });
  const digital = (date: string, amount: number, patch: Partial<Transaction> = {}) =>
    charge(date, amount, { rawName: 'SF DIGITAL', ...patch });

  it('ties one, and with it all of that name or those of about that amount', () => {
    const own = tied();
    const picked = digital('2026-11-01', -1_699);
    const same = digital('2026-08-01', -1_649);
    const dear = digital('2026-08-02', -9_900);
    const left = [
      digital('2026-08-03', -1_699, { recurringId: 'rec_gym' }),
      digital('2026-08-04', -1_699, { userEditedFields: ['recurringId'] }),
      digital('2026-08-05', -1_699, { kind: 'transfer' }),
      digital('2026-08-06', 1_699),
    ];
    const others = [own, picked, same, dear, ...left];

    const one = tieCharge(bill(), picked, 'none', others, NOW);
    expect(ids(one.transactions)).toEqual([picked.id]);
    expect(one.recurring).toMatchObject({ lastDate: '2026-11-01', expectedAmount: -1_699 });
    expect(one.recurring.matches).toBeUndefined();

    const about = tieCharge(bill(), picked, 'about', others, NOW);
    expect(ids(about.transactions)).toEqual([picked.id, same.id]);
    expect(about.recurring.matches).toEqual([{ name: 'sf digital', about: -1_699 }]);
    expect(about.transactions[1]).toMatchObject({ recurringId: 'rec_films', userEditedFields: [] });

    const all = tieCharge(about.recurring, picked, 'all', others, NOW);
    expect(ids(all.transactions)).toEqual([picked.id, same.id, dear.id]);
    // The wider rule takes the place of the narrow one.
    expect(all.recurring.matches).toEqual([{ name: 'sf digital' }]);
    expect(tieCharge(all.recurring, picked, 'about', others, NOW).recurring.matches).toEqual([
      { name: 'sf digital' },
    ]);
  });

  it('forgets a name with what came by it, and keeps what you tied or another name covers', () => {
    const own = tied();
    const byHand = digital('2026-11-01', -1_699, {
      recurringId: 'rec_films',
      userEditedFields: ['recurringId'],
    });
    const came = digital('2026-08-01', -1_699, { recurringId: 'rec_films' });
    const dear = digital('2026-08-02', -9_900, { recurringId: 'rec_films' });
    const item = bill({
      matches: [{ name: 'sf digital' }, { name: 'sf digital', about: -9_900 }],
    });
    const change = forgetMatch(item, { name: 'sf digital' }, [own, byHand, came, dear], NOW);
    expect(ids(change.transactions)).toEqual([came.id]);
    expect(change.recurring).toMatchObject({
      lastDate: '2026-11-01',
      matches: [{ name: 'sf digital', about: -9_900 }],
    });
  });

  it('says why something cannot be a charge of a bill', () => {
    const item = bill();
    expect(whyNotCharge(item, digital('2026-11-01', -1))).toBeNull();
    expect(whyNotCharge(item, digital('2026-11-01', 100))).toBe('This is money that came in.');
    expect(
      whyNotCharge(bill({ kind: 'income', expectedAmount: 100 }), digital('2026-11-01', -1)),
    ).toBe('This is money that went out.');
    expect(whyNotCharge(item, digital('2026-11-01', -1, { currency: 'INR' }))).toBe(
      'This is in INR, not USD.',
    );
    expect(whyNotCharge(item, digital('2026-11-01', -1, { kind: 'transfer' }))).toBe(
      'This moves money between your own accounts.',
    );
    expect(whyNotCharge(item, digital('2026-11-01', -1, { splitParentId: 'x' }))).toBe(
      'This is one part of a divided purchase. Pick the whole.',
    );
  });
});
