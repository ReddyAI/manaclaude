import { createSampleData } from '@manaclaude/shared/sample';
import {
  asMeant,
  categoryNamed,
  isCashCommand,
  isQuestion,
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
      someDay: null,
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
    // The way it comes out of dictation.
    ['Paid $1,200 rent on the first', '1200', '2026-12-01', null, 'cat_rent'],
    ['had lunch at Chipotle today, it was 15 dollars', '15', TODAY, 'Chipotle', 'cat_dining'],
    ['took an Uber for 23 dollars yesterday', '23', '2026-12-24', 'Uber', 'cat_rideshare'],
    ["spent 22 dollars at Trader Joe's and it was for groceries", '22', null, "Trader Joe's", null],
    ['expense 35 haircut', '35', null, 'Haircut', 'cat_household'],
    ['new expense: 20 dollars, pizza', '20', null, 'Pizza', 'cat_dining'],
    ['okay so I spent 20 dollars for lunch', '20', null, 'Lunch', 'cat_dining'],
    ['Can you add 20 dollars for lunch?', '20', null, 'Lunch', 'cat_dining'],
    ["I'd like to log 6 dollars for coffee", '6', null, null, 'cat_coffee'],
    // What it was, and who for.
    ['add 40 dollars gift for mom', '40', null, 'Gift for mom', 'cat_gifts'],
    ['add 25 dollars medicine for dad', '25', null, 'Medicine for dad', 'cat_health'],
    // It goes in the cash wallet as it is.
    ['paid 2000 rupees to maid yesterday cash', '2000', '2026-12-24', 'Maid', 'cat_household'],
    ['add an expense of 45 dollars to my cash account for gas', '45', null, null, 'cat_gas'],
    // "Auto loan interest" is no reason to file a ride under loans.
    ['spent five hundred rupees on auto', '500', null, 'Auto', 'cat_rideshare'],
  ])('%s', (text, amount, date, name, categoryId) => {
    const got = read(text);
    expect(got).toMatchObject({ amount, date, name });
    if (categoryId) expect(got.categoryId).toBe(categoryId);
    expect(isCashCommand(text)).toBe(true);
  });

  it.each([
    ['add 12 dollars for lunch today', '12', 'USD'],
    ['spent 1 dollar on gum', '1', 'USD'],
    ['spent 5 bucks on coffee', '5', 'USD'],
    ['add USD 12 for lunch', '12', 'USD'],
    ['spent 80 cents on gum', '0.80', 'USD'],
    ['spent $.50 on gum', '0.50', 'USD'],
    ['I got 2k dollars from dad', '2000', 'USD'],
    ['spent 12 dollars and 50 cents on lunch', '12.50', 'USD'],
    ['add $12 and 5 cents for lunch', '12.05', 'USD'],
    ['a 30-dollar haircut', '30', 'USD'],
    ['spent ten dollars on lunch', '10', 'USD'],
    ['spent twenty-five bucks on gas', '25', 'USD'],
    ['spent a dollar on gum', '1', 'USD'],
    ['add 500 rupees for tea', '500', 'INR'],
    ['spent 1 rupee on gum', '1', 'INR'],
    ['paid rs. 250 for an auto', '250', 'INR'],
    ['paid Rs.1,20,000/- for a bike', '120000', 'INR'],
    ['spent 250 rs on an auto', '250', 'INR'],
    ['add ₹90 for chai', '90', 'INR'],
    ['spent 90 INR on chai', '90', 'INR'],
    ['spent 1.5 lakh rupees on a bike', '150000', 'INR'],
    ['spent ₹1.5 lakh on a bike', '150000', 'INR'],
    ['spent 2 thousand 500 rupees on shoes', '2500', 'INR'],
    ['spent two hundred and fifty rupees on dinner', '250', 'INR'],
    ['spent 1 lakh 20 thousand rupees on a bike', '120000', 'INR'],
    ['spent 20 euros on dinner', '20', 'EUR'],
    ['add €20 for dinner', '20', 'EUR'],
    ['add 20 € for dinner', '20', 'EUR'],
    ['spent 20 on dinner in euros', '20', 'EUR'],
    ['spent 30 pounds at Tesco', '30', 'GBP'],
    ['spent 40 Canadian dollars on gas', '40', 'CAD'],
    ['spent CA$40 on gas', '40', 'CAD'],
    ['spent 20 CHF at Migros', '20', 'CHF'],
    ['add 500 yen for tea', '500', 'JPY'],
    // Nothing said: the currency you look at money in.
    ['spent 9 on chai', '9', null],
    ['add 8.75 coffee', '8.75', null],
    ['add 1,250.75 shoes', '1250.75', null],
    ['spent fifty on lunch', '50', null],
    ['add thirty five for gas', '35', null],
    ['spent about 30 at Kroger', '30', null],
    ['add 45 for 2 movie tickets', '45', null],
    ['spent 1.5 lakh on a bike', '150000', null],
    // Other things that are counted.
    ['spent 5 on 2 pounds of apples', '5', null],
    // An answer that is the number alone, as a phone writes down a small one.
    ['Twelve.', '12', null],
    ['it was about forty five', '45', null],
    ['a hundred', '100', null],
    // The way prices are said out loud.
    ['two fifty rupees for an auto', '250', 'INR'],
    ['spent six ninety nine dollars on a phone', '699', 'USD'],
    ['add twelve fifty for coffee', null, null],
    ['got 2 coffees for 9', '9', null],
    ['add 3 tacos 9', '9', null],
    ['spent 3 at a dollar store', '3', null],
    ['spent 12 at the 99 cents store', '12', null],
    ['bought 2 $5 coffees', '5', 'USD'],
    ['paid a driver', null, null],
    // Either could be the price.
    ['add 20 lunch for 2', null, null],
  ])('%s: %s %s', (text, amount, currency) => {
    expect(read(text)).toMatchObject({ amount, currency });
  });

  it('knows money that came in', () => {
    expect(read('got $100 from dad')).toMatchObject({ income: true, amount: '100', name: 'Dad' });
    expect(read('received 50 cash from selling a chair')).toMatchObject({
      income: true,
      amount: '50',
    });
    expect(read('got $20 back from Priya')).toMatchObject({ income: true, amount: '20' });
    expect(read('got lunch at Chipotle for $11')).toMatchObject({
      income: false,
      name: 'Chipotle',
    });
    expect(read('got 2 coffees from Corner Cafe for $9')).toMatchObject({
      income: false,
      amount: '9',
      name: 'Corner Cafe',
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
    expect(day('on the first')).toBe('2026-12-01');
    expect(day('on the twenty-third')).toBe('2026-12-23');
    expect(day('on December twenty first')).toBe('2026-12-21');
    expect(day('on twentieth')).toBe('2026-12-20');
    expect(day('on 20th')).toBe('2026-12-20');
    expect(day('2 days back')).toBe('2026-12-23');
    expect(day('an hour ago')).toBe(TODAY);
    expect(day('today morning')).toBe(TODAY);
  });

  it('knows when only the week or the month was said', () => {
    expect(read('spent 40 on gas last week')).toMatchObject({ date: null, someDay: 'last week' });
    expect(read('spent 60 on shoes the other day')).toMatchObject({
      date: null,
      someDay: 'the other day',
      name: 'Shoes',
    });
    expect(read('paid 1200 rent for this month').someDay).toBeNull();
    const asked = withAnswer(read('spent 40 on gas last week'), 'on Friday', data, TODAY);
    expect(asked).toMatchObject({ date: TODAY, someDay: null });
  });

  it('leaves what only sounds like a day alone', () => {
    expect(read('spent 15 at Saks on 5th Avenue')).toMatchObject({ date: null, name: 'Saks' });
    expect(read('add 20 for the first aid kit')).toMatchObject({
      date: null,
      name: 'First aid kit',
    });
    expect(read('spent 9 at First Watch')).toMatchObject({ date: null, name: 'First Watch' });
  });

  it('reads times, and leaves shops with numbers alone', () => {
    const time = (text: string) => read(text).time;
    expect(time('spent 5 at 7pm')).toBe('7:00 PM');
    expect(time('spent 5 at 7:05 a.m.')).toBe('7:05 AM');
    expect(time('spent 5 around 19:30')).toBe('7:30 PM');
    expect(time('spent 5 at noon')).toBe('12:00 PM');
    // Without am or pm: by the meal, or by when shops are open.
    expect(time('add 12 dollars for lunch at 1')).toBe('1:00 PM');
    expect(time('add 30 dollars for dinner at 7:30')).toBe('7:30 PM');
    expect(time('spent 9 on breakfast at 8')).toBe('8:00 AM');
    expect(time('took an Uber for $23 yesterday at 9 at night')).toBe('9:00 PM');
    expect(time("spent 80 dollars at the store at 3 o'clock")).toBe('3:00 PM');
    // Either half of the day, so it is noted as it was said.
    expect(time('add 12 dollars at 10:30 for donuts')).toBe('10:30');
    expect(parts('spent 12 at 7-Eleven at 11')).toMatchObject({
      time: '11',
      name: '7-Eleven',
      amount: '12',
    });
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
      someDay: null,
      time: null,
      name: null,
      what: null,
      note: null,
      categoryId: null,
      guessed: false,
    });
    // Two numbers and no way to tell.
    expect(read('add lunch 2 9').amount).toBeNull();
    // Four times three, perhaps.
    expect(read('add 3 tacos at $4 each')).toMatchObject({ amount: null, currency: 'USD' });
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
    'add $5 for tea and $6 for coffee',
    'add 5 for tea and 6 for coffee',
    'spent 12 dollars at Kroger and 8 dollars at Shell',
    'add 6.50 for coffee and mark it reviewed',
    'Add 1 lakh rupees to my NRE account',
    'add 100 dollars to my emergency fund',
    'I had 50 dollars in my wallet',
    'Can you set the grocery budget to $300?',
    'Can I spend $200 on shoes this month?',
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
    'add €20 for dinner',
    'add thirty five for gas',
    'cash 20 for lunch',
    'spent 12 dollars and 50 cents on lunch',
    'add 20 for tea and snacks',
    'add a $12 lunch',
    'log an 8 dollar coffee',
  ])('but not %s', (text) => {
    expect(isCashCommand(text)).toBe(true);
  });
});

describe('"add" that was heard as something else', () => {
  it.each([
    ['at 12 for lunch', 'add 12 for lunch'],
    ['At $12 for lunch', 'Add $12 for lunch'],
    ['ad twelve dollars for lunch', 'add twelve dollars for lunch'],
    ['Had $12 for lunch', 'Add $12 for lunch'],
    ['edit $5 coffee', 'add $5 coffee'],
    ['And 20 at Kroger', 'Add 20 at Kroger'],
    ['a $12 lunch', 'add $12 lunch'],
    ['okay, at 12 dollars for lunch', 'okay, add 12 dollars for lunch'],
  ])('%s', (said, meant) => {
    expect(asMeant(said)).toBe(meant);
    expect(isCashCommand(meant)).toBe(true);
  });

  it.each([
    'At 12 I had lunch for $15',
    'At 12, lunch for 15',
    'at 12:30 lunch at Chipotle',
    'at 3 pm remind me',
    'had $50 left',
    'had 2 coffees for 9',
    'at Shell for $20',
    'edit my last purchase',
    'edit $12 lunch to $15',
    'Edit $12 coffee to travel',
    'Edit 45 at Costco to groceries',
    'edit $20 taxi under work',
    'edit $45 to groceries',
    'a coffee for $4',
    'add $12 for lunch',
  ])('but not in: %s', (said) => {
    expect(asMeant(said)).toBe(said);
  });

  it('reads what is left the usual way', () => {
    expect(parts('add a $12 lunch')).toMatchObject({ amount: '12', name: 'Lunch' });
  });
});

it('tells a question from something to do that was asked nicely', () => {
  expect(isQuestion('Can you add $20 for lunch?')).toBe(false);
  expect(isQuestion('okay, could you please open my budgets?')).toBe(false);
  expect(isQuestion('Can I spend $200 on shoes?')).toBe(true);
  expect(isQuestion('did I pay rent this month')).toBe(true);
  expect(isQuestion('Would you say I spend too much on food?')).toBe(true);
});

it('finds a page by what people call it', () => {
  expect(placeNamed('budgets')?.id).toBe('budgets');
  expect(placeNamed('my gift cards')?.id).toBe('passes');
  expect(placeNamed('the subscriptions page')?.id).toBe('recurring');
  expect(placeNamed('dark mode')?.id).toBe('settings-appearance');
  expect(placeNamed('the moon')).toBeUndefined();
});
