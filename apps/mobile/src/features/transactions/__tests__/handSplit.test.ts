import type { Transaction } from '@manaclaude/shared';
import { createSampleData } from '@manaclaude/shared/sample';
import { resolveHandSplit, switchSplitBy, whyNoSplit, type HandPart } from '../handSplit';

const sample = createSampleData().transactions.find(
  (t) => t.kind === 'regular' && t.currency === 'USD' && !t.pending && !t.transferLinkId,
)!;
const txn = (amount: number, more: Partial<Transaction> = {}): Transaction => ({
  ...sample,
  amount,
  originalAmount: amount,
  excluded: false,
  isSplitParent: false,
  splitParentId: null,
  ...more,
});
const parts = (...texts: string[]): HandPart[] =>
  texts.map((text, i) => ({ id: `p${i}`, categoryId: `cat_${i}`, text, note: '' }));

describe('parts of an amount', () => {
  it('two empty parts are halves, and an odd cent goes to the first', () => {
    const r = resolveHandSplit(txn(-1001), parts('', ''), 'amount');
    expect(r.sizes).toEqual([501, 500]);
    expect(r.lines?.map((l) => l.amount)).toEqual([-501, -500]);
    expect(r.problem).toBeNull();
  });

  it('an empty part takes the rest', () => {
    const r = resolveHandSplit(txn(-10_000), parts('25.50', ''), 'amount');
    expect(r.lines?.map((l) => l.amount)).toEqual([-2550, -7450]);
  });

  it('three thirds add up exactly', () => {
    const r = resolveHandSplit(txn(-10_000), parts('', '', ''), 'amount');
    expect(r.lines?.reduce((s, l) => s + l.amount, 0)).toBe(-10_000);
  });

  it('money that came in stays positive', () => {
    const r = resolveHandSplit(txn(5000), parts('20', '30'), 'amount');
    expect(r.lines?.map((l) => l.amount)).toEqual([2000, 3000]);
  });

  it('keeps the category and a trimmed note of each part', () => {
    const list = parts('10', '');
    list[0]!.note = '  for Ravi ';
    const r = resolveHandSplit(txn(-3000), list, 'amount');
    expect(r.lines).toEqual([
      { amount: -1000, categoryId: 'cat_0', notes: 'for Ravi' },
      { amount: -2000, categoryId: 'cat_1' },
    ]);
  });

  it.each([
    ['too much', ['80', '30'], 'The parts come to $10.00 more than the $100.00 paid.'],
    [
      'too little',
      ['40', '30'],
      '$30.00 is left over. Add it to a part, or empty one part to give it the rest.',
    ],
    [
      'nothing for the empty part',
      ['100', ''],
      'Nothing is left for the empty part. Lower another part, or take the empty one out.',
    ],
    ['words', ['ten', ''], 'Part 1 needs an amount with at most 2 decimals.'],
    ['a third decimal', ['', '1.005'], 'Part 2 needs an amount with at most 2 decimals.'],
    ['zero', ['0', ''], 'Part 1 needs an amount with at most 2 decimals.'],
  ])('says what is wrong with %s', (_what, texts, problem) => {
    const r = resolveHandSplit(txn(-10_000), parts(...texts), 'amount');
    expect(r.problem).toBe(problem);
    expect(r.lines).toBeNull();
  });

  it('one cent between two empty parts leaves one with nothing', () => {
    const r = resolveHandSplit(txn(-3), parts('0.02', '', ''), 'amount');
    expect(r.problem).toBe('Part 3 comes to nothing. Take it out or give it more.');
  });
});

describe('parts of a hundred percent', () => {
  it('come out to the cent', () => {
    const r = resolveHandSplit(txn(-9999), parts('33.33', '33.33', ''), 'percent');
    expect(r.problem).toBeNull();
    expect(r.lines?.reduce((s, l) => s + l.amount, 0)).toBe(-9999);
    expect(r.sizes[0]).toBe(3333);
  });

  it('accept a percent sign and a decimal comma', () => {
    const r = resolveHandSplit(txn(-10_000), parts('12,5 %', '87.5%'), 'percent');
    expect(r.lines?.map((l) => l.amount)).toEqual([-1250, -8750]);
  });

  it('must not go over or stop short', () => {
    expect(resolveHandSplit(txn(-10_000), parts('80', '30'), 'percent').problem).toBe(
      'The parts come to 110%. Take off 10%.',
    );
    expect(resolveHandSplit(txn(-10_000), parts('80', '10'), 'percent').problem).toBe(
      '10% is left over. Add it to a part, or empty one part to give it the rest.',
    );
  });
});

describe('changing between amounts and percentages', () => {
  it('keeps what was typed', () => {
    const t = txn(-20_000);
    const percent = switchSplitBy(t, parts('50', ''), 'percent');
    expect(percent.map((p) => p.text)).toEqual(['25', '']);
    expect(switchSplitBy(t, percent, 'amount').map((p) => p.text)).toEqual(['50.00', '']);
  });

  it('empties what it cannot read', () => {
    expect(switchSplitBy(txn(-20_000), parts('x', '1'), 'percent').map((p) => p.text)).toEqual([
      '',
      '0.5',
    ]);
  });
});

describe('what can be split', () => {
  it('an ordinary purchase can, a pending, linked or split one cannot', () => {
    expect(whyNoSplit(txn(-1000))).toBeNull();
    expect(whyNoSplit(txn(-1))).toBe('This amount is too small to split.');
    expect(whyNoSplit(txn(-1000, { pending: true }))).toMatch(/posts/);
    expect(whyNoSplit(txn(-1000, { transferLinkId: 'l' }))).toMatch(/transfers/);
    expect(whyNoSplit(txn(-1000, { splitParentId: 'p' }))).toMatch(/split line/);
    expect(whyNoSplit(txn(-1000, { excluded: true }))).toMatch(/Excluded/);
  });
});
