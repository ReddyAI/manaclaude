import { NOTHING_SAVED } from '@manaclaude/shared';
import { askedForView, asksToSee, endOf, isNo } from '../ended';

const claim = (goal: string, say: string) =>
  endOf({ goal, say, kept: false, yours: false, again: false });

it.each([
  'How much did I spend on coffee?',
  'can you please show me the Costco charges',
  'Find the Netflix bill',
  'compare my March and April groceries',
  'What did I change yesterday',
  'take me to the budget for coffee',
])('needs nothing saved for: %s', (goal) => {
  expect(asksToSee(goal)).toBe(true);
  expect(claim(goal, 'Here it is.')).toMatchObject({ phase: 'told', line: 'Here it is.' });
});

it.each([
  'Add $12 for lunch',
  'Can you add $20 for lunch?',
  'Set my coffee budget to $70',
  'find the Costco charge and mark it reviewed',
  'Open the groceries budget, set it to 500',
  'please rename Shell to Shell gas',
  'my coffee budget should be $70',
  'Turn on the lock',
  'put the Target charge under Household',
])('looks once more when nothing was saved for: %s', (goal) => {
  expect(asksToSee(goal)).toBe(false);
  expect(claim(goal, 'Done.')).toBe(NOTHING_SAVED);
});

it('goes by the answer too when the request has no word for a change', () => {
  expect(claim('Coffee budget $70', 'Coffee is $70 now.')).toBe(NOTHING_SAVED);
  expect(claim('Coffee budget $70', 'I added it.')).toBe(NOTHING_SAVED);
  expect(claim('Coffee this month', 'You spent $45 in 5 purchases')).toMatchObject({
    phase: 'told',
    line: 'You spent $45 in 5 purchases. Nothing was saved.',
  });
});

it('believes it when something was kept, whatever was asked', () => {
  const kept = { kept: true, yours: false, again: true };
  expect(endOf({ goal: 'Add $12', say: 'Added.', ...kept })).toMatchObject({ phase: 'done' });
  expect(endOf({ goal: 'Show me', say: 'Here.', ...kept })).toMatchObject({ phase: 'done' });
});

it('says that nothing was saved after a no, whatever the AI says', () => {
  const after = (goal: string, say: string) =>
    endOf({ goal, say, kept: false, yours: true, again: false });
  for (const [goal, say, line] of [
    ['Add $12 for coffee', 'Added $12 for coffee.', 'Added $12 for coffee. Nothing was saved.'],
    ['Add $12 for coffee', 'Okay', 'Okay. Nothing was saved.'],
    ['Coffee budget $70', 'Coffee is $70 now.', 'Coffee is $70 now. Nothing was saved.'],
    // It says so itself.
    ['Add $12 for coffee', 'Nothing was added.', 'Nothing was added.'],
    // Nothing was to be saved.
    ['Show my coffee', 'You added 3 this week.', 'You added 3 this week.'],
    ['Coffee this month', 'You spent $45.', 'You spent $45.'],
  ] as const)
    expect(after(goal, say)).toMatchObject({ phase: 'told', line });
});

it('tells a page shown in another way from what was asked for', () => {
  expect(askedForView('show everything in rupees', ['displayCurrencyMode'])).toBe(true);
  expect(askedForView('change the currency to INR', ['displayCurrencyMode'])).toBe(true);
  expect(askedForView('fold all the budget groups', ['collapsedBudgetGroups'])).toBe(true);
  expect(askedForView('show bills as a list', ['recurringView'])).toBe(true);
  expect(askedForView('Add 500 in rupees for lunch', ['displayCurrencyMode'])).toBe(false);
  expect(askedForView('mark the rent paid', ['recurringView', 'collapsedBudgetGroups'])).toBe(
    false,
  );
  expect(askedForView('show bills as a list', [])).toBe(false);
});

it('knows a plain no', () => {
  for (const no of [
    'No',
    'no.',
    "Don't",
    "No, don't",
    "don't add it",
    'cancel',
    'No thanks',
    'never mind',
    'leave it',
  ])
    expect([no, isNo(no)]).toEqual([no, true]);
  for (const other of ['No, make it 50', "don't know", 'Not today but yesterday', '50', 'Yes'])
    expect([other, isNo(other)]).toEqual([other, false]);
});
