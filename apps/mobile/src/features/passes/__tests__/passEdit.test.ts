import type { Pass } from '@manaclaude/shared';
import {
  bodyOf,
  checkEntry,
  checkPass,
  draftFromPass,
  expiryText,
  expiryTone,
  groupByKind,
  newPassDraft,
} from '../passEdit';

/** The pass form and the spend form. Invented data only. */

const card: Pass = {
  id: 'pass_gc',
  kind: 'gift_card',
  name: 'Invented bookshop card',
  merchant: 'Invented Books',
  currency: 'USD',
  startingBalance: 5_000,
  entries: [{ id: 'e1', date: '2026-11-02', amount: -1_250, note: 'Paperbacks' }],
  code: '6006491234567890',
  codeFormat: 'code128',
  expiresOn: '2028-01-31',
  notes: null,
  archived: false,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-02T00:00:00.000Z',
};

describe('the pass form', () => {
  it('turns a new gift card into the body to save', () => {
    const draft = {
      ...newPassDraft('USD'),
      name: '  Invented cafe card ',
      merchant: ' ',
      code: ' 12345 ',
      startingBalance: '25.50',
      expiresOn: '2027-06-30',
    };
    expect(checkPass(draft, null)).toEqual({
      body: {
        kind: 'gift_card',
        name: 'Invented cafe card',
        merchant: null,
        currency: 'USD',
        startingBalance: 2_550,
        entries: [],
        code: '12345',
        codeFormat: 'code128',
        expiresOn: '2027-06-30',
        notes: null,
        archived: false,
      },
      problems: {},
    });
  });

  it('keeps the entries and archive flag of the pass being changed', () => {
    const draft = { ...draftFromPass(card, 'USD'), name: 'Renamed' };
    expect(draft.startingBalance).toBe('50.00');
    const { body } = checkPass(draft, { ...card, archived: true });
    expect(body).toEqual({ ...bodyOf(card), name: 'Renamed', archived: true });
  });

  it('saves a membership with no code as text only and no money', () => {
    const draft = { ...newPassDraft('INR'), kind: 'membership' as const, name: 'Invented gym' };
    draft.shape = 'none';
    expect(checkPass(draft, null).body).toMatchObject({
      codeFormat: 'none',
      code: null,
      currency: null,
      startingBalance: null,
    });
  });

  it('says what to fix', () => {
    const bad = {
      ...newPassDraft('USD'),
      name: ' ',
      code: '',
      startingBalance: 'abc',
      expiresOn: '2027-02-30',
    };
    expect(checkPass(bad, null).problems).toEqual({
      name: 'Give it a name, for example the shop.',
      code: 'Type the number under the barcode, or pick Text only.',
      startingBalance: 'Enter a plain amount, for example 50.',
      expiresOn: 'Pick a date, or leave it empty.',
    });
    expect(
      checkPass({ ...newPassDraft('USD'), name: 'x', code: 'Café 1' }, null).problems.code,
    ).toMatch(/Try QR code/);
    expect(
      checkPass({ ...newPassDraft('USD'), name: 'x', shape: 'qr', code: 'Café 1' }, null).body,
    ).not.toBeNull();
  });

  it("keeps the kind of barcode that's on the card, with the closest one for an older app", () => {
    const draft = { ...newPassDraft('USD'), name: 'Invented market card' };
    const shop = { ...draft, shape: 'ean13' as const, code: '4 006381 333931' };
    expect(checkPass(shop, null).body).toMatchObject({
      code: '4006381333931',
      codeKind: 'ean13',
      codeFormat: 'code128',
    });
    expect(checkPass({ ...shop, code: '4006381333932' }, null).problems.code).toBe(
      "The last digit doesn't fit the others. Check the number.",
    );
    const ticket = { ...draft, shape: 'aztec' as const, code: 'SEAT 12F' };
    expect(checkPass(ticket, null).body).toMatchObject({ codeKind: 'aztec', codeFormat: 'qr' });

    // Opened again it is still that kind, and picking the standard one drops it.
    const saved: Pass = { ...card, code: '4006381333931', codeKind: 'ean13' };
    expect(draftFromPass(saved, 'USD').shape).toBe('ean13');
    const plain = { ...draftFromPass(saved, 'USD'), shape: 'code128' as const };
    expect(checkPass(plain, saved).body).not.toHaveProperty('codeKind');
  });

  it('will not drop spends by lowering the balance below them or changing the kind', () => {
    const lower = { ...draftFromPass(card, 'USD'), startingBalance: '10' };
    expect(checkPass(lower, card).problems.startingBalance).toMatch(/more than this/);
    const kind = { ...draftFromPass(card, 'USD'), kind: 'loyalty' as const };
    expect(checkPass(kind, card).problems.startingBalance).toMatch(/Only a gift card/);
  });
});

describe('spends and top-ups', () => {
  const draft = { amount: '12.50', date: '2026-11-20', note: ' Lunch ' };

  it('makes a spend negative and a top-up positive', () => {
    expect(checkEntry(draft, 'spend', card, 'e2').entry).toEqual({
      id: 'e2',
      date: '2026-11-20',
      amount: -1_250,
      note: 'Lunch',
    });
    expect(checkEntry({ ...draft, note: '' }, 'add', card, 'e3').entry).toEqual({
      id: 'e3',
      date: '2026-11-20',
      amount: 1_250,
      note: null,
    });
  });

  it('refuses a spend larger than what is left, a zero and a bad date', () => {
    expect(checkEntry({ ...draft, amount: '37.51' }, 'spend', card, 'e2').problems.amount).toBe(
      'That is more than is left on the card.',
    );
    expect(checkEntry({ ...draft, amount: '37.50' }, 'spend', card, 'e2').entry).not.toBeNull();
    expect(checkEntry({ ...draft, amount: '0' }, 'add', card, 'e2').problems.amount).toMatch(
      /more than 0/,
    );
    expect(checkEntry({ ...draft, date: '2026-11-31' }, 'add', card, 'e2').problems.date).toMatch(
      /^Pick a date/,
    );
  });
});

describe('showing a pass', () => {
  it('warns within 30 days of expiry and once it has passed', () => {
    expect(expiryTone(null, '2026-12-14')).toBe('ok');
    expect(expiryTone('2027-01-14', '2026-12-14')).toBe('ok');
    expect(expiryTone('2027-01-13', '2026-12-14')).toBe('soon');
    expect(expiryTone('2026-12-14', '2026-12-14')).toBe('soon');
    expect(expiryTone('2026-12-13', '2026-12-14')).toBe('past');
    expect(expiryText('2028-01-31', '2026-12-14')).toBe('Expires Jan 31, 2028');
    expect(expiryText('2026-12-13', '2026-12-14')).toBe('Expired Dec 13, 2026');
    // The days left, once there are few.
    expect(expiryText('2027-01-13', '2026-12-14')).toBe('Expires Jan 13, 2027, in 30 days');
    expect(expiryText('2027-01-14', '2026-12-14')).toBe('Expires Jan 14, 2027');
    expect(expiryText('2026-12-15', '2026-12-14')).toBe('Expires tomorrow');
    expect(expiryText('2026-12-14', '2026-12-14')).toBe('Expires today');
  });

  it('groups passes by kind in a fixed order', () => {
    const gym = { ...card, id: 'p2', kind: 'membership' as const };
    const gift2 = { ...card, id: 'p3' };
    expect(groupByKind([gym, card, gift2]).map((g) => [g.kind, g.passes.map((p) => p.id)])).toEqual(
      [
        ['gift_card', ['pass_gc', 'p3']],
        ['membership', ['p2']],
      ],
    );
  });
});
