import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import type {
  AssistantStep,
  AssistantStepRequest,
  AssistantStepResponse,
} from '@manaclaude/shared';
import { fakeBackend, json } from '../../../data/backend/__tests__/helpers';
import { setBackendConfigForTests } from '../../../data/backend/config';
import { BottomSheet } from '../../../design/components/BottomSheet';
import { Button } from '../../../design/components/Button';
import { SegmentedControl, Switch, TextField } from '../../../design/components/Controls';
import { DateField } from '../../../design/components/DateField';
import { Private } from '../../../design/components/Private';
import { Screen } from '../../../design/components/Screen';
import { Text } from '../../../design/components/Text';
import { goToScreen } from '../../../navigation/navigate';
import { stopAssistant } from '../assistant';
import { nowText } from '../aiRun';
import { forgetForTests } from '../memory';
import { setPaceForTests } from '../hands';
import { readPage } from '../page';
import { getAssistant } from '../state';
import { letItRun, reply, Root, tell, until } from './helpers';

jest.mock('react-native/Libraries/Components/View/View', () => ({
  __esModule: true,
  default: 'View',
}));
jest.mock('../../../navigation/navigate', () => ({
  goTo: jest.fn(),
  goToScreen: jest.fn(),
  goBack: jest.fn(),
  goReplace: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const removed = jest.fn();

/** A page with one of each. */
function Demo() {
  const [amount, setAmount] = useState('250');
  const [day, setDay] = useState('2026-11-05');
  const [saved, setSaved] = useState('nothing');
  const [on, setOn] = useState(false);
  const [way, setWay] = useState<'month' | 'year'>('month');
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState('');
  return (
    <Screen title="Budget">
      <Text>{`Saved: ${saved}`}</Text>
      <TextField label="Amount" value={amount} onChangeText={setAmount} testID="amount" />
      <DateField label="From" value={day} onChange={setDay} max="2026-11-30" testID="from" />
      <SegmentedControl
        accessibilityLabel="Every"
        options={[
          { value: 'month', label: 'Month' },
          { value: 'year', label: 'Year' },
        ]}
        value={way}
        onChange={setWay}
      />
      <Switch value={on} onValueChange={setOn} accessibilityLabel="Carry over" />
      <Button label="More" variant="secondary" onPress={() => setOpen(true)} />
      <Button label="Save" onPress={() => setSaved(amount)} />
      <Button label="Delete budget" variant="danger" onPress={removed} testID="delete" />
      <TextField label="Card number" value={token} onChangeText={setToken} secret testID="card" />
      <Private>
        <Text>Your key is k-1234.</Text>
        <Button label="Make a new key" onPress={removed} />
      </Private>
      <BottomSheet visible={open} onClose={() => setOpen(false)} title="More about it">
        <Text>Only this is read now.</Text>
      </BottomSheet>
    </Screen>
  );
}

/** Goes on to its next page a while after it is asked to. */
let slowly: ((title: string | null) => void) | undefined;
function Slow() {
  const [title, setTitle] = useState<string | null>('First');
  useEffect(() => {
    slowly = setTitle;
  }, []);
  // The page before has gone, the next one isn't there yet.
  if (title === null) return null;
  return (
    <Screen title={title}>
      <Button label="Go on" onPress={() => setTimeout(() => setTitle('Second'), 300)} />
    </Screen>
  );
}

type Answer = Partial<AssistantStepResponse> | ((r: AssistantStepRequest) => unknown);
let backend: ReturnType<typeof fakeBackend>;
const STEP = 'POST /v1/assistant/step';

function answering(...answers: Answer[]) {
  backend = fakeBackend({
    [STEP]: (call) => {
      const next = answers.length > 1 ? answers.shift()! : answers[0]!;
      const given = typeof next === 'function' ? next(call.body as AssistantStepRequest) : next;
      return json(200, {
        status: 'working',
        say: '',
        choices: [],
        steps: [],
        ...(given as object),
      });
    },
  });
}
const asked = () => backend.sent(STEP).map((c) => c.body as AssistantStepRequest);

/** The number of a control on the page that was sent. */
function numberOf(r: AssistantStepRequest, label: string): number {
  const line = r.page.text.split('\n').find((l) => /^\[/.test(l) && l.includes(`"${label}"`));
  if (!line) throw new Error(`no ${label} in\n${r.page.text}`);
  return Number(/^\[(\d+)\]/.exec(line)![1]);
}
const tap = (r: AssistantStepRequest, label: string): AssistantStep => ({
  do: 'tap',
  on: numberOf(r, label),
  text: null,
});
const type = (r: AssistantStepRequest, label: string, text: string): AssistantStep => ({
  do: 'type',
  on: numberOf(r, label),
  text,
});

beforeAll(letItRun);
beforeEach(async () => {
  jest.clearAllMocks();
  forgetForTests();
  setPaceForTests(0.05);
  setBackendConfigForTests({ url: 'https://api.demo.test', token: 'demo-token' });
  await render(
    <Root>
      <Demo />
    </Root>,
  );
});
afterEach(async () => {
  await act(() => stopAssistant());
  setBackendConfigForTests({ url: '', token: '' });
});

it('reads the page as text, with what each control holds', () => {
  expect(readPage().text.split('\n')).toEqual([
    'Budget',
    'Saved: nothing',
    '[1] field "Amount" = "250"',
    '[2] date "From" = "2026-11-05"',
    '[3] option "Every: Month" (chosen)',
    '[4] option "Every: Year"',
    '[5] switch "Carry over" off',
    '[6] button "More"',
    '[7] button "Save" (saves)',
    '[8] button "Delete budget" (theirs)',
    '[9] field "Card number" = ""',
    '(Private: only they can see or change what is here.)',
  ]);
});

it('never presses what saves without reading the page again first', async () => {
  answering(
    (r) => ({ say: 'Changing it', steps: [type(r, 'Amount', '300'), tap(r, 'Save')] }),
    (r) => ({ say: 'Saving', steps: [tap(r, 'Save')] }),
    { status: 'done', say: 'The budget is $300 now.' },
  );
  expect(await tell('Set the budget to $300', 'done')).toBe('The budget is $300 now.');
  expect(screen.getByText('Saved: 300')).toBeTruthy();
  const [first, second, third] = asked();
  expect(first!).toMatchObject({
    goal: 'Set the budget to $300',
    log: [],
    page: { title: 'Budget', sheet: false },
  });
  expect(first!.now).toBe(nowText());
  expect(first!.places.map((p) => p.id)).toEqual(expect.arrayContaining(['budgets', 'cash']));
  expect(second!.page.text).toContain('Saved: nothing');
  expect(second!.page.text).toContain('[1] field "Amount" = "300"');
  expect(second!.log).toEqual([
    'Typed "300" into "Amount".',
    'Not pressed yet: "Save" saves, so read the page again first.',
  ]);
  expect(third!.log.at(-1)).toBe('Pressed "Save".');
});

it('leaves deleting to you, and goes on when you say so', async () => {
  answering((r) => ({ say: 'Deleting it', steps: [tap(r, 'Delete budget')] }), {
    status: 'done',
    say: 'It is gone.',
  });
  expect(await tell('Delete the budget', 'yours')).toBe(
    '"Delete budget" is yours to press. Press it if that is what you want, then Continue.',
  );
  expect(removed).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('delete'));
  expect(removed).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByTestId('assistant-continue'));
  await until('done');
  expect(asked()[1]!.log).toEqual([
    '"Delete budget" is theirs to press.',
    'They were asked to press "Delete budget" themselves, and said to go on.',
  ]);
});

it("never reads back a card's number, and still types one in", async () => {
  answering((r) => ({ steps: [type(r, 'Card number', '6035 1111')] }), {
    status: 'done',
    say: 'Done.',
  });
  await tell('The card number is 6035 1111', 'done');
  expect(screen.getByTestId('card').props.value).toBe('6035 1111');
  expect(asked()[1]!.page.text).toContain('field "Card number" = "(hidden)"');
  expect(asked()[1]!.log).toEqual(['Typed "6035 1111" into "Card number".']);
});

it('asks you, and hands your answer on', async () => {
  answering(
    { status: 'ask', say: 'How much?', choices: ['$200', '$300'] },
    { status: 'done', say: 'Fine.' },
  );
  expect(await tell('Change the budget', 'asking')).toBe('How much?');
  expect(screen.getByText('$200')).toBeTruthy();
  await reply('$280', 'done');
  expect(asked()[1]!.log).toEqual(['You asked: How much?', 'They answered: $280']);
});

it('remembers what you asked before and how it ended', async () => {
  answering({ status: 'done', say: 'The budget is $300 now.' }, { status: 'done', say: 'Done.' });
  await tell('Set the budget to $300', 'done');
  await tell('Make that 350', 'done');
  expect(asked()[0]!.before).toEqual([]);
  expect(asked()[1]!.before).toEqual([
    { goal: 'Set the budget to $300', ended: 'The budget is $300 now.' },
  ]);
  void tell('Wait', 'asking').catch(() => {});
  await act(() => stopAssistant());
  await tell('Go on', 'done');
  expect(asked().at(-1)!.before!.at(-1)).toEqual({
    goal: 'Wait',
    ended: 'They stopped it before it was finished.',
  });
  // Another backend is another set of books.
  await act(() => setBackendConfigForTests({ url: 'https://other.test', token: 'demo-token' }));
  await tell('Go on', 'done');
  expect(asked().at(-1)!.before).toEqual([]);
});

it('works dates, choices and switches, and reads a sheet by itself', async () => {
  answering(
    (r) => ({
      steps: [
        type(r, 'From', '2026-11-09'),
        tap(r, 'Every: Year'),
        tap(r, 'Carry over'),
        tap(r, 'More'),
        tap(r, 'Every: Month'),
      ],
    }),
    { steps: [{ do: 'back', on: null, text: null }] },
    { status: 'done', say: 'Done.' },
  );
  await tell('Try everything', 'done');
  const [, second, third] = asked();
  // The sheet opened, so what came after it was left out.
  expect(second!.page).toMatchObject({ title: 'More about it', sheet: true });
  expect(second!.page.text).toContain('Only this is read now.');
  expect(second!.page.text).not.toContain('Amount');
  expect(third!.page.text).toContain('= "2026-11-09"');
  expect(third!.page.text).toContain('[4] option "Every: Year" (chosen)');
  expect(third!.page.text).toContain('switch "Carry over" on');
  expect(third!.log.at(-1)).toBe('Closed "More about it".');
});

it('says when a date is refused, or a number is not on the page', async () => {
  answering(
    (r) => ({ steps: [type(r, 'From', '2026-12-24'), tap(r, 'Every: Year')] }),
    { steps: [{ do: 'tap', on: 99, text: null }] },
    { status: 'stuck', say: 'That day is too late.' },
  );
  expect(await tell('Start on December 24', 'stuck')).toBe('That day is too late.');
  expect(asked()[2]!.log).toEqual([
    '"From" didn\'t take "2026-12-24". It needs a real day as YYYY-MM-DD.',
    'There is no [99] on this page.',
  ]);
});

it('opens pages', async () => {
  answering(
    { say: 'Opening', steps: [{ do: 'open', on: null, text: 'recurring' }] },
    { status: 'done', say: 'Done.' },
  );
  await tell('Cancel my gym bill', 'done');
  expect(goToScreen).toHaveBeenCalledWith('/recurring');
});

it('tells the AI what you changed yourself while it waited', async () => {
  answering({ steps: [{ do: 'wait', on: null, text: null }] }, { status: 'done', say: 'Done.' });
  void tell('Set it to $300', 'done').catch(() => {});
  await waitFor(() => screen.getByTestId('assistant-shield'), { interval: 1 });
  await fireEvent(screen.getByTestId('assistant-shield'), 'pressIn');
  await until('paused');
  await act(() => new Promise<void>((r) => setTimeout(r, 30)));
  await fireEvent.changeText(screen.getByTestId('amount'), '320');
  await fireEvent.press(screen.getByTestId('assistant-continue'));
  await until('done');
  expect(asked().at(-1)!.log).toEqual(
    expect.arrayContaining(['They changed "Amount" from "250" to "320" themselves. Keep that.']),
  );
});

it('stops when nothing changes any more', async () => {
  answering({ steps: [{ do: 'wait', on: null, text: null }] });
  expect(await tell('Wait for the moon', 'stuck')).toBe(
    'Nothing on the screen changed any more, so I stopped.',
  );
  expect(asked().length).toBeLessThan(6);
});

it.each([
  [404, 'not_found', 'older than this app'],
  [409, 'ai_disabled', 'AI is switched off'],
  [503, 'ai_unavailable', "The AI didn't answer. No key is set."],
])('explains a %i from the backend', async (status, error, words) => {
  backend = fakeBackend({ [STEP]: () => json(status, { error, message: 'No key is set.' }) });
  expect(await tell('Set the budget to $300', 'stuck')).toContain(words);
});

it('says what works without a backend', async () => {
  await act(() => setBackendConfigForTests({ url: '', token: '' }));
  expect(await tell('Set the budget to $300', 'stuck')).toContain("isn't connected to one");
  void tell('Open budgets', 'done').catch(() => {});
  await waitFor(() => expect(goToScreen).toHaveBeenCalledWith('/budgets'), { interval: 5 });
  // Being there says enough.
  await waitFor(() => expect(getAssistant()).toBeNull());
});

it('gives a page that is slow to open time to show', async () => {
  // Slower than the other tests, so what it waits for can't be over before it looks.
  setPaceForTests(0.5);
  jest.mocked(goToScreen).mockImplementation(() => {
    slowly?.(null);
    setTimeout(() => slowly?.('Third'), 600);
  });
  await render(
    <Root>
      {/* In a wide window this is there all the time, with or without a page beside it. */}
      <Text>The sidebar</Text>
      <Slow />
    </Root>,
  );
  const seen: string[] = [];
  const look =
    (then: Answer): Answer =>
    (r) => {
      seen.push(r.page.title);
      return typeof then === 'function' ? then(r) : then;
    };
  answering(
    look((r) => ({ steps: [tap(r, 'Go on')] })),
    look({ steps: [{ do: 'open', on: null, text: 'rules' }] }),
    look({ status: 'done', say: 'There.' }),
  );
  await tell('Walk through the pages', 'done');
  expect(seen).toEqual(['First', 'Second', 'Third']);
});
