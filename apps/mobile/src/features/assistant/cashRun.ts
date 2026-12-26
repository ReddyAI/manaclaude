import {
  addDays,
  formatDayHeader,
  formatMoney,
  formatShortDate,
  parseMoneyInput,
  todayLocal,
  type CurrencyCode,
  type Id,
  type LocalDate,
} from '@manaclaude/shared';
import { canSaveToBackend } from '../../data/backend/sync';
import { errorText } from '../../data/backend/client';
import { getSettings } from '../../data/settingsStore';
import { getFinance } from '../../data/store';
import { controlAt } from '../../design/reach';
import { goTo } from '../../navigation/navigate';
import { createCashAccount } from '../accounts/actions';
import { checkCashAccount } from '../accounts/cashAccount';
import { newestCashEntry } from '../transactions/actions';
import {
  padAmount,
  padDisplay,
  padReduce,
  pickCashAccount,
  quickAddCategories,
  quickAddCurrency,
  type PadKey,
} from '../transactions/cash';
import { takeAmount, takeEither } from './amount';
import { categoryNamed, paidByCard, readCash, withAnswer, type CashCommand } from './cashCommand';
import { act, settle, type Step } from './hands';
import { findById, readPage, type Change, type Page, type PageControl } from './page';
import { Said } from './said';
import { done, stuck, told, unlessTouched, type Ending, type Talk } from './talk';

/**
 * Adds a cash entry from a sentence without any AI: it asks for what is
 * missing, fills the same form you would, reads it back before the press that
 * saves it, and opens the entry.
 */

const CANCEL = /^(?:cancel|stop|never ?mind|forget it|no|don't(?: add it)?)[.!]?$/i;
/** No cash there was before. */
const NO_CASH = /^(?:none|nothing|zero|no cash|empty|i had (?:none|nothing))\b/i;
const NOTHING_ADDED = told('Nothing was added.');
const QUESTIONS = 6;
const LOOKS = 40;
/** The same step this often in a row means the form doesn't take it. */
const TRIES = 3;

/** What the form should hold. */
export interface Wanted {
  income: boolean;
  currency: CurrencyCode;
  /** As the number pad holds it. */
  amount: string;
  date: LocalDate;
  name: string;
  notes: string;
  categoryId: Id;
}

type Filled = CashCommand & { amount: string; categoryId: Id };
const isFilled = (c: CashCommand): c is Filled => c.amount !== null && c.categoryId !== null;

/** The two amounts the words could mean when they leave it open, and the words without them. */
function whichAmount(text: string) {
  const said = new Said(text);
  const either = takeAmount(new Said(text)).amount ? null : takeEither(said);
  return { either, rest: said.text };
}

/** Asks until the amount, the day and the category are known. Null when you call it off. */
async function complete(goal: string, talk: Talk, today: LocalDate): Promise<Filled | null> {
  const data = getFinance();
  let { either, rest } = whichAmount(goal);
  let known = readCash(rest, data, today);
  let again = '';
  for (let asked = 0; asked < QUESTIONS; asked += 1) {
    if (!known.amount) {
      const about = known.name ?? known.what;
      const answer = either
        ? await talk.ask(`Was it ${either[0]} or ${either[1]}?`, either)
        : await talk.ask(
            about || known.categoryId || again
              ? `${again}How much was it?`
              : 'How much was it, and what was it for?',
          );
      if (CANCEL.test(answer)) return null;
      ({ either, rest } = whichAmount(answer));
      known = withAnswer(known, rest, data, today);
      again = known.amount ? '' : "I didn't see an amount in that. ";
    } else if (known.later) {
      const answer = await talk.ask(
        `${formatShortDate(known.later, today)} hasn't come yet. Which day was it?`,
        ['Today', 'Yesterday'],
      );
      if (CANCEL.test(answer)) return null;
      known = withAnswer({ ...known, later: null }, answer, data, today);
      again = '';
    } else if (known.someDay) {
      const like = formatShortDate(addDays(today, -7), today);
      const answer = await talk.ask(
        `${again}Which day was it, ${known.someDay}? Say it like ${like}.`,
      );
      if (CANCEL.test(answer)) return null;
      known = withAnswer(known, answer, data, today);
      again = known.someDay ? "I didn't see a day in that. " : '';
    } else if (!known.categoryId) {
      const usual = quickAddCategories(data, known.income ? 'income' : 'expense', today);
      const answer = await talk.ask(
        `${again}Which category${known.name ? ` is ${known.name}` : ''}?`,
        usual.slice(0, 6).map((c) => c.name),
      );
      if (CANCEL.test(answer)) return null;
      const id = categoryNamed(answer, data, known.income);
      known = { ...known, categoryId: id };
      again = id ? '' : `There is no category "${answer}". `;
    }
    if (isFilled(known) && !known.later && !known.someDay) return known;
  }
  return null;
}

const atTime = (time: string) => `At ${time}`;

/** The amount as the pad will hold it, or null when it can't hold it. */
export function onPad(amount: string, currency: CurrencyCode): string | null {
  const typed = [...amount].reduce((v, key) => padReduce(v, key as PadKey, currency), '');
  return padAmount(typed, currency) === parseMoneyInput(amount, currency) ? typed : null;
}

const valueOf = (c: PageControl): string => controlAt(c.node)?.value ?? '';
const isOn = (c: PageControl): boolean => Boolean(controlAt(c.node)?.on);

export interface CashStep {
  step: Step;
  say: string;
}

/**
 * The next press or word, from what the form holds now, so it doesn't matter
 * what you changed in between. Null when the form isn't there.
 */
export function nextCashStep(page: Page, want: Wanted, today: LocalDate): CashStep | null {
  const id = (testID: string) => findById(page, testID);
  const option = (label: string) => page.controls.find((c) => c.label.startsWith(label));
  const tap = (c: PageControl, say: string): CashStep => ({ step: { do: 'tap', on: c.n }, say });
  const type = (c: PageControl, text: string, say: string): CashStep => ({
    step: { do: 'type', on: c.n, text },
    say,
  });
  const shown = padDisplay(want.amount, want.currency);

  const tile = id(`cash-category-${want.categoryId}`);
  if (tile) {
    // The second step repeats what the first one held. It has to be right before the press that saves.
    const lines = page.text.split('\n');
    const right =
      lines.includes(`${want.income ? '+' : ''}${shown}`) &&
      lines.includes(cashDetails(want, today)) &&
      lines.some((l) => l.endsWith(` · ${want.currency}`));
    const back = id('cash-back');
    return right || !back
      ? tap(tile, `Everything is there. Saving it in ${tile.label}`)
      : tap(back, 'Something is different. Going back to correct it');
  }

  const pad = id('cash-pad');
  if (!pad) return null;
  const way = option(`Money out or in: ${want.income ? 'Received' : 'Spent'}`);
  if (way && !isOn(way)) return tap(way, want.income ? 'It is money received' : 'It is spending');
  const wallet = option(`Wallet: ${want.currency}`);
  if (wallet && !isOn(wallet)) return tap(wallet, `Switching to the ${want.currency} wallet`);
  if (valueOf(pad) !== shown) return type(pad, want.amount, `Typing ${shown}`);
  const date = id('cash-date');
  if (date && valueOf(date) !== want.date)
    return type(date, want.date, `Setting the day to ${formatDayHeader(want.date, today)}`);
  const name = id('cash-name');
  if (name && valueOf(name) !== want.name)
    return type(name, want.name, want.name ? `Typing "${want.name}"` : 'Clearing the name');
  const note = id('cash-note');
  if (want.notes || note) {
    const add = id('cash-note-add');
    if (!note && add) return tap(add, 'Adding a note');
    if (note && valueOf(note) !== want.notes)
      return type(note, want.notes, `Noting "${want.notes}"`);
  }
  const next = id('cash-next');
  return next ? tap(next, 'Going on to the category') : null;
}

/** What you corrected by hand counts more than the words it started from. */
export function withChanges(want: Wanted, changes: readonly Change[]): Wanted {
  let next = want;
  for (const { id, label, to } of changes) {
    if (label.startsWith('Money out or in: ') && to === 'on')
      next = { ...next, income: label.endsWith('Received') };
    else if (label.startsWith('Wallet: ') && to === 'on')
      next = { ...next, currency: label.slice('Wallet: '.length) as CurrencyCode };
    else if (id === 'cash-date') next = { ...next, date: to };
    else if (id === 'cash-name') next = { ...next, name: to };
    else if (id === 'cash-note') next = { ...next, notes: to };
  }
  const pad = changes.find((c) => c.id === 'cash-pad');
  const typed = pad && onPad(pad.to.replace(/[^\d.]/g, ''), next.currency);
  return typed ? { ...next, amount: typed } : next;
}

/** The line above the categories: the day, the name and the note. */
const cashDetails = (want: Wanted, today: LocalDate): string =>
  [formatDayHeader(want.date, today), want.name, want.notes].filter(Boolean).join(' · ');

export async function addCash(goal: string, talk: Talk): Promise<Ending> {
  const today = todayLocal();
  if (paidByCard(goal)) {
    const answer = await talk.ask(
      'Card and app payments come in from your bank by themselves, so adding this could count it twice. Add it as cash anyway?',
      ['Add it as cash', "Don't add it"],
    );
    if (CANCEL.test(answer)) return NOTHING_ADDED;
  }
  const command = await complete(goal, talk, today);
  if (!command) return NOTHING_ADDED;

  const { displayCurrencyMode, primaryCurrency } = getSettings();
  const currency = command.currency ?? quickAddCurrency(displayCurrencyMode, primaryCurrency);
  if (pickCashAccount(getFinance().accounts, currency))
    return fillForm(command, currency, talk, today);
  if (!canSaveToBackend())
    return stuck(
      `There is no ${currency} cash account to put it in. Your backend keeps them, so connect to it in Settings, Backend first.`,
    );
  const wallet = await makeWallet(currency, talk);
  if (typeof wallet !== 'string') return wallet;
  const ending = await fillForm(command, currency, talk, today);
  return ending && { ...ending, line: `${ending.line} ${wallet}` };
}

/**
 * Asks how much cash there was, and makes the account for it. Hands back what
 * to say about it at the end, or the ending when there is none.
 */
async function makeWallet(currency: CurrencyCode, talk: Talk): Promise<string | Ending> {
  const none = formatMoney(0, currency, { cents: 'never' });
  let ask = `You don't have a ${currency} cash account yet. I can make one and put this in it. How much cash did you have before this?`;
  let before: string | null = null;
  for (let asked = 0; asked < QUESTIONS && before === null; asked += 1) {
    const answer = await talk.ask(ask, [`Start at ${none}`, "Don't add it"]);
    if (CANCEL.test(answer)) return NOTHING_ADDED;
    const { either, rest } = whichAmount(answer);
    before = NO_CASH.test(answer)
      ? '0'
      : either
        ? await talk.ask(`Was it ${either[0]} or ${either[1]}?`, either)
        : takeAmount(new Said(rest)).amount;
    ask = "I didn't see an amount in that. How much cash did you have before this?";
  }
  const { accounts } = getFinance();
  const taken = (name: string) =>
    accounts.some((a) => !a.hidden && a.name.trim().toLowerCase() === name.toLowerCase());
  const name =
    ['Wallet', `Wallet ${currency}`].find((n) => !taken(n)) ?? `Wallet ${currency} ${todayLocal()}`;
  const { body } = checkCashAccount(
    { name, currency, balance: before ?? '', isDefault: true },
    accounts,
  );
  if (!body) return told("I didn't get how much cash there was, so nothing was added.");
  talk.say(`Making the cash account "${name}"`);
  try {
    await createCashAccount(body);
  } catch (e) {
    return stuck(`The cash account could not be made, so nothing was added. ${errorText(e)}`);
  }
  const had = body.balance ? `, with ${formatMoney(body.balance, currency)} in it before this` : '';
  return `I made the cash account "${name}" for it${had}.`;
}

/** Fills in the cash form in front of you, saves it and opens the entry. */
async function fillForm(
  command: Filled,
  currency: CurrencyCode,
  talk: Talk,
  today: LocalDate,
): Promise<Ending> {
  const { categories } = getFinance();
  const filed = categories.find((c) => c.id === command.categoryId)?.name.toLowerCase();
  // "At Shell for gas" in Gas says it already.
  const extra = command.what?.toLowerCase() === filed ? null : command.what;
  const amount = onPad(command.amount, currency);
  if (!amount) return stuck(`The cash form can't hold ${command.amount} ${currency}.`);
  let want: Wanted = {
    income: command.income,
    currency,
    amount,
    date: command.date ?? today,
    name: command.name ?? '',
    notes: [command.time ? atTime(command.time) : null, extra, command.note]
      .filter(Boolean)
      .join(', '),
    categoryId: command.categoryId,
  };

  const before = newestCashEntry();
  /** The entry, once there is one: the press that saves makes it, or you did. */
  const made = () => {
    const newest = newestCashEntry();
    return newest && newest !== before ? showEntry(newest.saved, command, today, talk) : undefined;
  };
  let opened = false;
  let last = '';
  let same = 0;
  let pressed: Page | undefined;
  const look = async (): Promise<Ending | undefined> => {
    const page = await settle(talk.checkpoint, pressed);
    pressed = undefined;
    const yours = made();
    if (yours) return yours;
    const next = nextCashStep(page, want, today);
    if (!next) {
      if (opened) return told('The form was closed, so nothing was added.');
      talk.say('Opening the cash form');
      const outcome = await act({ do: 'open', place: 'cash' }, page, talk.checkpoint);
      if (!outcome.ok) return stuck(outcome.said);
      await settle(talk.checkpoint);
      opened = true;
      return undefined;
    }
    opened = true;
    const key = JSON.stringify(next.step);
    same = key === last ? same + 1 : 1;
    last = key;
    if (same > TRIES) return stuck(`I stopped, because the form didn't take this: ${next.say}.`);
    talk.say(next.say);
    await act(next.step, page, talk.checkpoint);
    if (next.step.do === 'tap') pressed = page;
    return made();
  };
  for (let turn = 0; turn < LOOKS; turn += 1) {
    const ended = await unlessTouched(look, (changes) => {
      want = withChanges(want, changes);
    });
    if (ended !== undefined) return ended;
  }
  return stuck('I stopped, because the cash form did not get finished.');
}

/** Waits until the entry is saved, then opens it and says what is in it. */
async function showEntry(
  saved: Promise<string | null>,
  command: CashCommand,
  today: LocalDate,
  talk: Talk,
): Promise<Ending> {
  talk.say('Saving');
  const id = await saved;
  if (talk.stopped()) return null;
  const { transactions, categories } = getFinance();
  const entry = transactions.find((t) => t.id === id);
  if (!entry) return stuck("It wasn't saved, so it was taken off the list again.");
  const was = readPage();
  goTo(`/transactions/${encodeURIComponent(entry.id)}`);
  // What it says next is about the entry on screen, so that has to be there first.
  await settle(async () => undefined, was);
  if (talk.stopped()) return null;
  const category = categories.find((c) => c.id === entry.categoryId)?.name ?? 'no category';
  const day = formatDayHeader(entry.date, today).replace(/^(?:Today|Yesterday)$/, (d) =>
    d.toLowerCase(),
  );
  const parts = [
    `${formatMoney(Math.abs(entry.amount), entry.currency)} ${entry.amount > 0 ? 'received' : 'spent'}`,
    entry.name === category ? '' : entry.name,
    category,
    day,
  ].filter(Boolean);
  const guessed = command.guessed && entry.categoryId === command.categoryId;
  return done(
    [
      `Added: ${parts.join(', ')}.`,
      guessed ? `${category} is a guess from your words.` : '',
      command.time ? 'The time is in its note.' : '',
      'It is open for you to check.',
    ]
      .filter(Boolean)
      .join(' '),
  );
}
