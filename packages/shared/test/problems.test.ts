import { describe, expect, it } from 'vitest';
import { errorName, placesOf, safeMessage, safePath, stackOf, PROBLEM_SHAPES } from '../src';

/** What gets into a crash report, and what never does. */

function thrown(work: () => unknown): Error {
  try {
    work();
  } catch (e) {
    return e as Error;
  }
  throw new Error('It did not throw.');
}

describe('the sentence of an error', () => {
  it('stays when an engine or React says it, which can only quote names from the code', () => {
    for (const said of [
      "Cannot read property 'amount' of undefined",
      "Cannot read properties of null (reading 'id')",
      "Property 'foo' doesn't exist",
      'x.map is not a function (it is undefined)',
      'undefined is not a function',
      'account is not defined',
      'Invalid array length',
      'Maximum call stack size exceeded',
      'Rendered more hooks than during the previous render.',
      'D1_ERROR: no such column: seller: SQLITE_ERROR',
      'HTTP 500 internal',
    ])
      expect(safeMessage(said)).toBe(said);
    // This engine's own words, whatever they are now.
    const nothing = undefined as unknown as { amount: number };
    expect(safeMessage(thrown(() => nothing.amount).message)).toMatch(/amount/);
    expect(safeMessage(thrown(() => (nothing as unknown as () => void)()).message)).not.toBeNull();
  });

  it('is cut where React goes on about what was in it', () => {
    expect(
      safeMessage('Objects are not valid as a React child (found: object with keys {Rosa})'),
    ).toBe('Objects are not valid as a React child');
    expect(
      safeMessage('Minified React error #31; visit https://react.dev/errors/31?args[]=Rosa'),
    ).toBe('Minified React error #31');
  });

  it('is left out when it could hold a name, an amount or what was typed', () => {
    for (const said of [
      'No account called Rosa Diaz',
      'Unexpected token \'R\', "Rosa owes 40" is not valid JSON',
      '40.12 is not a number',
      'UNIQUE constraint failed',
      'D1_ERROR: near "Rosa": syntax error',
      'pbd_4f9c is not valid',
      'Rosa is not a function of 12',
      '',
      undefined,
      { message: 'x' },
    ])
      expect(safeMessage(said)).toBeNull();
  });
});

describe('where it happened', () => {
  it('is read from the stacks of phones and browsers, without the address of your backend', () => {
    expect(
      placesOf(
        [
          'TypeError: No account called Rosa',
          '    at TransactionRow (address at index.android.bundle:1:1234567)',
          '    at anonymous (address at index.android.bundle:1:99)',
          '    at async save (https://passbook.invented.workers.dev/_expo/static/js/web/index-1a2b.js?x=Rosa:10:20)',
          '    at https://passbook.invented.workers.dev/index-1a2b.js:7:8',
          '    at Array.map (native)',
          'onPress@https://passbook.invented.workers.dev/index.js:3:4',
        ].join('\n'),
      ),
    ).toEqual([
      'TransactionRow (index.android.bundle:1:1234567)',
      'anonymous (index.android.bundle:1:99)',
      'save (index-1a2b.js:10:20)',
      'index-1a2b.js:7:8',
      'Array.map (native)',
      'onPress (index.js:3:4)',
    ]);
  });

  it('names the parts of the page', () => {
    expect(placesOf('\n    at Rows (<anonymous>)\n    in Screen\n    at View', 2)).toEqual([
      'Rows (anonymous)',
      'Screen',
    ]);
  });

  it('never has the sentence in it, not even one made to look like a place', () => {
    const e = new Error('Not found:\n    at Rosa (Diaz:1:2)');
    expect(stackOf(e)).not.toContain('Rosa');
    expect(placesOf(stackOf(e)).join()).not.toContain('Rosa');
    expect(placesOf(stackOf(e))[0]).toContain('problems.test.ts');
    expect(stackOf('Rosa')).toBe('');
  });

  it('fits what the Worker takes', () => {
    for (const place of placesOf(thrown(() => JSON.parse('{')).stack))
      expect(place).toMatch(PROBLEM_SHAPES.place);
  });
});

it('a name is a name', () => {
  expect(errorName(new TypeError('x'))).toBe('TypeError');
  expect(errorName({ name: 'Rosa owes 40, "x"' })).toBe('Error');
  expect(errorName('Rosa')).toBe('Error');
  expect(errorName(null)).toBe('Error');
});

it('an address has no ids', () => {
  expect(safePath('/v1/transactions/txn_a1b2?q=Rosa')).toBe('/v1/transactions/*');
  expect(safePath('/v1/budgets/2026-12/cat_groceries')).toBe('/v1/budgets/*/*');
  expect(safePath('/v1/link/enable_banking/banks?country=DE')).toBe(
    '/v1/link/enable_banking/banks',
  );
  expect(safePath('/v1/tags/Caf%C3%A9')).toBe('/v1/tags/*');
});
