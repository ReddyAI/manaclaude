import { describe, expect, it } from 'vitest';
import { all, centsOf, dateOf, dayOf, first, textOf } from '../src/read';
import { partIds, tidyTitle } from '../src/shop';

describe('centsOf', () => {
  it.each([
    ['$1,234.56', 123456],
    ['$25.82', 2582],
    ['-$25.82', -2582],
    ['\u2212$25.82', -2582],
    ['($25.82)', -2582],
    ['$7', 700],
    ['$7.5', 750],
    ['US$ 12,000.00', 1200000],
    ['FREE', 0],
  ])('reads %s', (text, cents) => expect(centsOf(text)).toBe(cents));

  it.each(['', 'Pending', '$'])('leaves "%s" alone', (text) => expect(centsOf(text)).toBeNull());
});

describe('dateOf', () => {
  it.each([
    ['November 5, 2026', '2026-11-05'],
    ['Nov 5, 2026', '2026-11-05'],
    ['Sept. 30, 2026', '2026-09-30'],
    ['Order placed December 25, 2026', '2026-12-25'],
    ['Ordered on 5 November 2026', '2026-11-05'],
  ])('reads %s', (text, date) => expect(dateOf(text)).toBe(date));

  it.each(['February 30, 2026', 'Yesterday', 'Arriving Monday', 'Order 5 of 2026'])(
    'leaves "%s" alone',
    (text) => expect(dateOf(text)).toBeNull(),
  );
});

describe('dayOf', () => {
  // The tests run in Chicago.
  it('gives the person’s own day', () => {
    expect(dayOf('2026-11-06T03:30:00Z')).toBe('2026-11-05');
    expect(dayOf('2026-11-05T21:30:00-06:00')).toBe('2026-11-05');
    expect(dayOf('nothing')).toBeNull();
  });
});

describe('finding elements', () => {
  const doc = new DOMParser().parseFromString(
    '<div class="a"><div class="a">in <b>side</b></div></div><p class="b">  two\n lines </p>',
    'text/html',
  );

  it('takes the first selector that finds something', () => {
    expect(first(doc, ['.none', '.b', '.a'])?.className).toBe('b');
    expect(first(doc, ['.none'])).toBeNull();
  });

  it('leaves out elements inside another one it found', () => {
    expect(all(doc, ['.none', '.a'])).toHaveLength(1);
    expect(all(doc, ['.none'])).toEqual([]);
  });

  it('puts text on one line', () => expect(textOf(doc.querySelector('.b'))).toBe('two lines'));
});

it('numbers charges of one order by their amount', () => {
  expect(partIds('112-1', [2582, 1000, 2582])).toEqual([
    '112-1/2582',
    '112-1/1000',
    '112-1/2582-2',
  ]);
});

it('keeps titles within what the Worker takes', () => {
  expect(tidyTitle(`  Desk \n lamp ${'x'.repeat(400)}`)).toHaveLength(300);
});
