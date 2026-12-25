import { Keyboard, Platform } from 'react-native';
import {
  controlAt,
  frontScreen,
  frontSheet,
  HIDDEN_VALUE,
  type Control,
  type PageNode,
} from '../../design/reach';
import { goToScreen } from '../../navigation/navigate';
import {
  bringIntoView,
  findById,
  isYours,
  readPage,
  rectOf,
  samePage,
  scrollPage,
  type Page,
} from './page';
import { placeById } from './places';
import { patchAssistant, getAssistant } from './state';

/**
 * Presses and types the way a finger would, in sight: the pointer goes there
 * first, then the control does what it does for you.
 */

export type Step =
  | { do: 'tap'; on: number }
  | { do: 'type'; on: number; text: string }
  | { do: 'enter'; on: number }
  | { do: 'open'; place: string }
  | { do: 'back' }
  | { do: 'scroll'; way: 'down' | 'up' }
  | { do: 'wait' };

export interface Outcome {
  /** What happened, for the AI's next look. */
  said: string;
  ok: boolean;
  /** Only you press this one: what it is called. */
  yours?: string;
}

/** Throws when the run was stopped, waits while it is paused. */
export type Checkpoint = () => Promise<void>;

/** Milliseconds. Tests go through them faster. */
const PACE = { travel: 360, press: 140, key: 90, letter: 28, settle: 220, look: 70 };
let speed = 1;
export function setPaceForTests(next: number): void {
  speed = next;
}

export const rest = (ms: number): Promise<void> =>
  new Promise((done) => setTimeout(done, ms * speed));

/** Typing never takes longer than this, however long the text. */
const TYPING_MS = 700;
const CALM_LOOKS = 40;
/** Saving to the backend can take a while. */
const BUSY_LOOKS = 300;
/** How long a press may take to show, about two seconds. */
const LATE_LOOKS = 28;
/** How long a form may take to open, about ten seconds: on a slow device it comes late, but it comes. */
const FORM_LOOKS = 150;

/** The bar's height and some room, for telling when it is in the way. */
const BAR_ROOM = 150;

/**
 * Waits until the page stops moving and nothing on it is still at work. With
 * the page as it was before a press, it also gives that press time to show.
 * A page with nothing on it is on its way: a slow computer takes the old one
 * away well before it has drawn the new one.
 */
export async function settle(checkpoint: Checkpoint, was?: Page): Promise<Page> {
  // A form that opens with the cursor in a field brings up the keyboard, which nobody types on now.
  if (Platform.OS !== 'web') Keyboard.dismiss();
  await rest(PACE.settle);
  let before = '';
  let page = readPage();
  for (let look = 0; look < BUSY_LOOKS; look += 1) {
    await checkpoint();
    page = readPage();
    const last = page.controls.at(-1);
    const busy = !page.drawn || page.controls.some((c) => controlAt(c.node)?.busy);
    const now = `${page.front} ${page.text} ${JSON.stringify(rectOf(last?.node))}`;
    const late = was !== undefined && look < LATE_LOOKS && samePage(was, page);
    if (now === before && !busy && !late) break;
    // Something that never stops moving is no reason to wait forever.
    if (!busy && look >= CALM_LOOKS) break;
    before = now;
    await rest(PACE.look);
  }
  return page;
}

/** Moves the pointer to the middle of a control, after bringing it into view. */
export async function pointAt(node: PageNode, checkpoint: Checkpoint, travel = PACE.travel) {
  if (bringIntoView(node)) await rest(PACE.travel);
  const rect = rectOf(node);
  const last = getAssistant()?.pointer;
  if (rect) {
    const to = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    patchAssistant({
      low: to.y < BAR_ROOM,
      pointer: { from: last?.to ?? to, to, presses: last?.presses ?? 0 },
    });
  }
  await rest(travel);
  await checkpoint();
}

function pulse(): void {
  const pointer = getAssistant()?.pointer;
  if (pointer) patchAssistant({ pointer: { ...pointer, presses: pointer.presses + 1 } });
}

async function press(node: PageNode, checkpoint: Checkpoint, quick = false): Promise<void> {
  await pointAt(node, checkpoint, quick ? PACE.key : PACE.travel);
  pulse();
  if (!quick) await rest(PACE.press);
  // Stop works up to the last moment.
  await checkpoint();
  controlAt(node)?.press?.();
}

/** The control a step is about, or why it can't be used. */
function target(
  page: Page,
  n: number,
): { node: PageNode; control: Control; label: string } | string {
  const found = page.controls.find((c) => c.n === n);
  if (!found) return `There is no [${n}] on this page.`;
  const control = controlAt(found.node);
  if (!control) return `"${found.label}" is no longer there.`;
  if (control.disabled) return `"${found.label}" is off for now.`;
  return { node: found.node, control, label: found.label };
}

const no = (said: string): Outcome => ({ said, ok: false });
const yes = (said: string): Outcome => ({ said, ok: true });

/** Waits until something has taken effect, for about a second unless it is given longer. */
async function soon(holds: () => boolean, checkpoint: Checkpoint, looks = 15): Promise<boolean> {
  for (let look = 0; look < looks; look += 1) {
    if (holds()) return true;
    await rest(PACE.look);
    await checkpoint();
  }
  return holds();
}

async function typeInto(page: Page, n: number, text: string, checkpoint: Checkpoint) {
  const t = target(page, n);
  if (typeof t === 'string') return no(t);
  const { node, control, label } = t;
  if (isYours(control, '')) return { ...no(`"${label}" is theirs to fill in.`), yours: label };
  if (control.keys) {
    // A number pad: key after key, each one pressed.
    const inner = new Map<string, PageNode>();
    const walk = (at: PageNode | string): void => {
      if (typeof at === 'string') return;
      const c = controlAt(at);
      if (c && c !== control && c.label && c.press) inner.set(c.label, at);
      for (const child of Array.from(at.childNodes ?? at.children ?? [])) walk(child);
    };
    walk(node);
    for (const key of control.keys(text)) {
      const at = inner.get(key);
      if (!at) return no(`There is no key "${key}" in "${label}".`);
      await press(at, checkpoint, true);
    }
    return yes(`Typed "${text}" into "${label}".`);
  }
  if (!control.type) return no(`Nothing can be typed into "${label}". Tap it instead.`);
  await pointAt(node, checkpoint);
  pulse();
  if (control.kind === 'date') control.type(text);
  else {
    const pause = Math.min(PACE.letter, TYPING_MS / Math.max(1, text.length));
    for (let i = 1; i <= text.length; i += 1) {
      controlAt(node)?.type?.(text.slice(0, i));
      await rest(pause);
      await checkpoint();
    }
    if (text === '') control.type('');
  }
  const wanted = control.kind === 'date' ? text.trim() : text;
  const held = await soon(() => {
    const value = controlAt(node)?.value;
    return value === wanted || (value === HIDDEN_VALUE && wanted !== '');
  }, checkpoint);
  if (!held && control.kind === 'date')
    return no(`"${label}" didn't take "${text}". It needs a real day as YYYY-MM-DD.`);
  // Some fields keep what was typed when you leave them.
  controlAt(node)?.leave?.();
  const now = held ? '' : ` It holds "${controlAt(node)?.value ?? ''}" now.`;
  return yes((text ? `Typed "${text}" into "${label}".` : `Emptied "${label}".`) + now);
}

async function open(id: string, checkpoint: Checkpoint): Promise<Outcome> {
  const place = placeById(id);
  if (!place) return no(`There is no page "${id}".`);
  const name = place.names[0]!;
  // Whatever is on top of the page goes first.
  for (let i = 0; frontSheet() && i < 5; i += 1) {
    frontSheet()?.close?.();
    await settle(checkpoint);
  }
  const button = place.press ?? place.via;
  let found = button ? findById(readPage(), button) : undefined;
  if (!found) {
    const was = frontScreen()?.title === name ? undefined : readPage();
    goToScreen(place.path);
    const page = await settle(checkpoint, was);
    found = place.press ? findById(page, place.press) : undefined;
    if (place.press && !found) return no(`"${name}" could not be opened from here.`);
  }
  if (found) await press(found.node, checkpoint);
  if (place.press && !(await soon(() => frontSheet() !== null, checkpoint, FORM_LOOKS)))
    return no(`"${name}" was pressed, but nothing opened.`);
  return yes(`Opened ${name}.`);
}

/** Carries out one step on the page as it was read. */
export async function act(step: Step, page: Page, checkpoint: Checkpoint): Promise<Outcome> {
  switch (step.do) {
    case 'tap': {
      const t = target(page, step.on);
      if (typeof t === 'string') return no(t);
      if (isYours(t.control, t.label)) {
        await pointAt(t.node, checkpoint);
        return { ...no(`"${t.label}" is theirs to press.`), yours: t.label };
      }
      if (!t.control.press) return no(`"${t.label}" can't be pressed.`);
      await press(t.node, checkpoint);
      return yes(`Pressed "${t.label}".`);
    }
    case 'type':
      return typeInto(page, step.on, step.text, checkpoint);
    case 'enter': {
      const t = target(page, step.on);
      if (typeof t === 'string') return no(t);
      if (!t.control.submit) return no(`Enter does nothing in "${t.label}".`);
      t.control.submit();
      return yes(`Pressed Enter in "${t.label}".`);
    }
    case 'open':
      return open(step.place, checkpoint);
    case 'back': {
      const sheet = frontSheet();
      if (sheet) {
        sheet.close?.();
        return yes(`Closed "${sheet.title}".`);
      }
      const button = findById(page, 'back-action');
      if (!button) return no('There is nothing to go back to.');
      await press(button.node, checkpoint);
      return yes('Went back.');
    }
    case 'scroll':
      return scrollPage(step.way)
        ? yes(`Scrolled ${step.way}.`)
        : no(`There is nothing more to see further ${step.way}.`);
    case 'wait':
      await rest(1000);
      return yes('Waited a moment.');
  }
}
