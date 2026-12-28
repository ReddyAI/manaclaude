import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROBLEM_LIMITS, PROBLEM_SHAPES } from '@manaclaude/shared';
import {
  buttonName,
  NAMED,
  notePress,
  noteStep,
  pageAt,
  putBefore,
  stepsSoFar,
} from '../../../data/steps';

/** The steps in a crash report, and that nothing of yours is in them. */

const last = () => stepsSoFar().at(-1);

describe('a button by its test id', () => {
  it('keeps what it is, and cuts off which one', () => {
    expect(buttonName('pass-save')).toBe('pass-save');
    expect(buttonName('txn-txn_8f3a')).toBe('txn-txn*');
    expect(buttonName('change-open-12')).toBe('change-open*');
    expect(buttonName('due-day-2026-12-28')).toBe('due-day*');
    expect(buttonName('eb-bank-Sparkasse Musterstadt')).toBe('eb-bank-*');
    expect(buttonName('bill-forget-netflix')).toBe('bill-forget-*');
    expect(buttonName('Rosa Diaz')).toBe('*');
  });

  it('says nothing of the keys that write a PIN or an amount', () => {
    const before = stepsSoFar().length;
    for (const key of ['pin-4', 'pin-0', 'pad-7', 'pad-.', 'pad-back']) notePress(key);
    notePress(undefined);
    expect(stepsSoFar()).toHaveLength(before);
  });

  it('fits what the Worker takes, whatever it is called', () => {
    for (const id of ['a', 'x-😀', '', 'pass-pin 4073', `long${'-long'.repeat(60)}`, 'A1'])
      expect(buttonName(id)).toMatch(PROBLEM_SHAPES.what);
  });
});

/**
 * A name in a test id that isn't cut off would be in the next crash report. Ids, dates
 * and words from the code are fine, so only what may be a name is looked at.
 */
it('every test id that ends in a name is known', () => {
  const src = join(__dirname, '..', '..', '..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !f.includes('__tests__'),
  );
  /** Looked at: these hold a word from the code, or nothing that can be pressed has them. */
  const fine = new Set([
    'tab-',
    'filter-',
    'filter-chip-',
    'filter-flag-',
    'filter-period-',
    'group-unknown-',
    'group-no-rate-',
    'import-total-',
    'mc-',
    'pad-',
    'palette-',
    'period-',
    'plan-field-',
    'report-by-',
    'review-group-',
    'settings-found-',
    'bill-alike-',
    'coming-',
    'due-',
    'changes-',
    'changes-all-',
    'cond-',
    'ai-service-',
    'new-account-subtype-',
  ]);
  const named: readonly string[] = NAMED;
  const unknown = files.flatMap((file) =>
    [...readFileSync(join(src, file), 'utf8').matchAll(/testID(?:=\{|: ?)`([^`$]+)\$\{([^}]+)\}/g)]
      .filter(([, , what]) => /(?:^|\.)(?:name|title|label|key|value|p|text|query)$/.test(what!))
      .map(([, start]) => start!)
      .filter((start) => !fine.has(start) && !named.includes(start))
      .map((start) => `${file}: ${start}`),
  );
  // If one holds a name, a shop or anything typed, add it to NAMED in data/steps.ts. Otherwise above.
  expect(unknown).toEqual([]);
});

it('keeps the last 200, and what was there before the app started comes first', () => {
  for (let i = 0; i < PROBLEM_LIMITS.steps + 50; i += 1) noteStep('pressed', 'pass-save');
  expect(stepsSoFar()).toHaveLength(PROBLEM_LIMITS.steps);
  putBefore([{ at: 1, did: 'opened', what: 'rules' }]);
  expect(stepsSoFar()).toHaveLength(PROBLEM_LIMITS.steps);
  expect(last()).toMatchObject({ did: 'pressed' });
});

it('writes a star for anything that looks like something of yours', () => {
  noteStep('asked', 'GET /v1/transactions/*', 200);
  expect(last()).toMatchObject({ what: 'GET /v1/transactions/*', status: 200 });
  for (const bad of ['GET /v1/transactions?q=Rosa', 'pin 40731962', 'Rosa Diaz', 'tag/12']) {
    noteStep('pressed', bad);
    expect(last()?.what).toBe('*');
  }
});

it('knows which page was open at a moment', () => {
  noteStep('opened', '(tabs)/transactions');
  expect(pageAt(Date.now())).toBe('(tabs)/transactions');
  expect(pageAt(0)).toBe('');
});
