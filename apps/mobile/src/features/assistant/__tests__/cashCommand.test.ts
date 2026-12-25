import { createSampleData } from '@manaclaude/shared/sample';
import {
  categoryNamed,
  isCashCommand,
  readCash,
  withAnswer,
  type CashCommand,
} from '../cashCommand';
import { placeNamed } from '../places';

const data = createSampleData();
/** A Friday. */
const TODAY = '2026-12-25';
const read = (text: string) => readCash(text, data, TODAY);
const parts = (text: string): Partial<CashCommand> => {
  const { amount, date, time, name, what, categoryId } = read(text);
  return { amount, date, time, name, what, categoryId };
};

describe('a cash entry in words', () => {
  it('takes everything that is said', () => {
    expect(read('Add an expense of $45 at Shell for gas yesterday at 6:30 pm')).toEqual({
      amount: '45',
      currency: 'USD',
      income: false,
      date: '2026-12-24',
      later: null,
      time: '6:30 PM',
      name: 'Shell',
      what: 'Gas',
      note: null,
      categoryId: 'cat_gas',
      guessed: true,
    });
  });

  it('takes what is to be noted', () => {
    expect(read('spent $30 at Pho Corner and note that it was dinner with friends')).toMatchObject({
      amount: '30',
      name: 'Pho Corner',
      what: null,
      note: 'It was dinner with friends',
      categoryId: 'cat_dining',
    });
    expect(read('add $12 for a book, with a note: birthday present for Sam')).toMatchObject({
      name: 'Book',
      note: 'Birthday present for Sam',
    });
    expect(read('note down $5 for tea')).toMatchObject({ amount: '5', name: 'Tea', note: null });
  });

  it.each([
    ['spent 12.50 on lunch', '12.50', null, 'Lunch', 'cat_dining'],
    ['add $20 groceries', '20', null, null, 'cat_groceries'],
    [
      'I paid 500 rupees to the auto driver on Dec 20',
      '500',
      '2026-12-20',
      'Auto driver',
      'cat_rideshare',
    ],
    ['bought 2 coffees for 9 this morning', '9', TODAY, '2 coffees', 'cat_coffee'],
    ['30 dollars haircut on 12/20', '30', '2026-12-20', 'Haircut', 'cat_household'],
    ['log 1,250.75 for new shoes 3 days ago', '1250.75', '2026-12-22', 'New shoes', 'cat_shopping'],
    [
      'add expense 15 movie tickets last night',
      '15',
      '2026-12-24',
      'Movie tickets',
      'cat_entertainment',
    ],
    ['record a $7 parking expense on the 3rd', '7', '2026-12-03', 'Parking', 'cat_car'],
    ['spent $60 at Kroger on Monday', '60', '2026-12-21', 'Kroger', 'cat_groceries'],
    ['add 2k for a laptop bag from Target', '2000', null, 'Target', null],
  ])('%s', (text, amount, date, name, categoryId) => {
    const got = read(text);
    expect(got).toMatchObject({ amount, date, name });
    if (categoryId) expect(got.categoryId).toBe(categoryId);
    expect(isCashCommand(text)).toBe(true);
  });

  it('knows money that came in', () => {
    expect(read('got $100 from dad')).toMatchObject({ income: true, amount: '100', name: 'Dad' });
    expect(read('received 50 cash from selling a chair')).toMatchObject({
      income: true,
      amount: '50',
    });
    expect(read('got lunch at Chipotle for $11')).toMatchObject({
      income: false,
      name: 'Chipotle',
    });
  });

  it('reads days the way they are said', () => {
    const day = (text: string) => read(`spent 5 on tea ${text}`).date;
    expect(day('')).toBeNull();
    expect(day('today')).toBe(TODAY);
    expect(day('the day before yesterday')).toBe('2026-12-23');
    expect(day('on Friday')).toBe(TODAY);
    expect(day('last Friday')).toBe('2026-12-18');
    expect(day('on Sat')).toBe('2026-12-19');
    expect(day('a week ago')).toBe('2026-12-18');
    expect(day('on 24 Dec')).toBe('2026-12-24');
    expect(day('December 1st, 2026')).toBe('2026-12-01');
    expect(day('on 2026-11-30')).toBe('2026-11-30');
    expect(day('24/12')).toBe('2026-12-24');
    expect(day('on Mar 3')).toBe('2026-03-03');
    // Not until next week, so it is asked about.
    expect(read('spent 5 on tea on Dec 28')).toMatchObject({ date: null, later: '2026-12-28' });
    // In January, December is the one that just was.
    expect(readCash('spent 5 on Dec 28', data, '2027-01-04').date).toBe('2026-12-28');
    expect(day('on Feb 31')).toBeNull();
  });

  it('reads times, and leaves shops with numbers alone', () => {
    const time = (text: string) => read(text).time;
    expect(time('spent 5 at 7pm')).toBe('7:00 PM');
    expect(time('spent 5 at 7:05 a.m.')).toBe('7:05 AM');
    expect(time('spent 5 around 19:30')).toBe('7:30 PM');
    expect(time('spent 5 at noon')).toBe('12:00 PM');
    expect(parts('spent $5 at 7-Eleven')).toMatchObject({
      time: null,
      name: '7-Eleven',
      amount: '5',
    });
  });

  it('takes a category that is named', () => {
    expect(read('add $18 at Corner Shop under Household')).toMatchObject({
      name: 'Corner Shop',
      categoryId: 'cat_household',
      guessed: false,
    });
    expect(categoryNamed('restaurants', data, false)).toBe('cat_dining');
    expect(categoryNamed('coffee', data, false)).toBe('cat_coffee');
    expect(categoryNamed('zzz', data, false)).toBeNull();
  });

  it('does not make up what is missing', () => {
    expect(read('add an expense')).toEqual({
      amount: null,
      currency: null,
      income: false,
      date: null,
      later: null,
      time: null,
      name: null,
      what: null,
      note: null,
      categoryId: null,
      guessed: false,
    });
    // Two numbers and no way to tell.
    expect(read('add 3 tacos 9').amount).toBeNull();
  });

  it('puts an answer together with what was said before', () => {
    const first = read('add an expense at Shell yesterday');
    const now = withAnswer(first, '45, for gas', data, TODAY);
    expect(now).toMatchObject({
      amount: '45',
      date: '2026-12-24',
      name: 'Shell',
      categoryId: 'cat_gas',
    });
    expect(withAnswer(read('spent 5 on Dec 28'), 'yesterday', data, TODAY)).toMatchObject({
      date: '2026-12-24',
      later: null,
    });
  });
});

describe('what is left to the AI', () => {
  it.each([
    'add $40 for dinner and split it with Sam',
    'set my restaurants budget to $300',
    'how much did I spend on coffee?',
    'add a rule for Uber',
    'I paid Sam back $20',
    'spent $50 every month on the gym',
    'rename the last transaction',
    'Put the Venmo payment under Restaurants and note that it was dinner with friends',
    'put my last purchase in Shopping',
    'add the $45 Shell payment to Gas',
    'add a note to the Costco purchase',
    'mark the $45 Shell payment as reviewed',
    'show what I spent at Costco',
    'find the $20 payment to Sam',
    'please move that expense to Travel',
    'could you change my last expense to $12',
    'make sure the rent is marked as paid',
    'turn off cash in the reports',
  ])('%s', (text) => {
    expect(isCashCommand(text)).toBe(false);
  });

  it.each([
    'add the $5 coffee expense',
    'add an expense',
    'add a payment of 20 to the plumber',
    'spent $30 at Pho Corner and note that it was dinner with friends',
    'log this expense: 12 dollars, tea',
    'paid the maid 2000 rupees',
    'gave my brother $40',
    '$6 parking',
  ])('but not %s', (text) => {
    expect(isCashCommand(text)).toBe(true);
  });
});

it('finds a page by what people call it', () => {
  expect(placeNamed('budgets')?.id).toBe('budgets');
  expect(placeNamed('my gift cards')?.id).toBe('passes');
  expect(placeNamed('the subscriptions page')?.id).toBe('recurring');
  expect(placeNamed('dark mode')?.id).toBe('settings-appearance');
  expect(placeNamed('the moon')).toBeUndefined();
});
