import {
  appNode,
  controlAt,
  frontScreen,
  frontSheet,
  outOfSight,
  PAGE_LAYER,
  passedBy,
  type Control,
  type PageNode,
} from '../../design/reach';

/**
 * Reads the page in front the way a person would: what is written on it, and
 * what can be pressed or typed into, from top to bottom.
 */

export interface PageControl {
  /** Its number in the page as text. */
  n: number;
  node: PageNode;
  /** What stands on it, with what a screen reader would add. */
  label: string;
}

export interface Page {
  /** Which page or sheet it is. */
  front: string;
  title: string;
  /** True for a form or a list on top of a page. */
  sheet: boolean;
  /** False while the page in front has nothing on it yet, whatever the sidebar beside it says. */
  drawn: boolean;
  /** The page as text, one line for each thing on it. */
  text: string;
  controls: readonly PageControl[];
}

/** Whether nothing happened in between: the same page or sheet, saying the same. */
export const samePage = (a: Page, b: Page): boolean => a.front === b.front && a.text === b.text;

/** Longer pages are cut here. The controls that were cut off are found by scrolling or searching. */
const MAX_LINES = 260;
const MAX_LABEL = 160;

const ELEMENT = 1;
const TEXT = 3;

export const childrenOf = (node: PageNode): readonly (PageNode | string)[] =>
  Array.from(node.childNodes ?? node.children ?? []);

const nameOf = (node: PageNode): string =>
  node.tagName ?? (typeof node.type === 'string' ? node.type : '');

/** Words on the page: a `Text` on the phone, what react-native-web draws for one in a browser. */
const isText = (node: PageNode): boolean =>
  node.nodeType === TEXT ||
  /^(RN:)?(Paragraph|Text|RawText)$/.test(nameOf(node)) ||
  (node.nodeType === ELEMENT && node.getAttribute?.('dir') === 'auto');

export function textOf(node: PageNode | string): string {
  if (typeof node === 'string') return node;
  return node.textContent ?? childrenOf(node).map(textOf).join('');
}

const clean = (text: string): string => text.replace(/\s+/g, ' ').trim();
const short = (text: string): string =>
  text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 3)}...` : text;

/** What a control says: its label for screen readers, and what is written on it when that says more. */
function labelOf(label: string | undefined, words: readonly string[]): string {
  const written = [...new Set(words)].join(' | ');
  const spoken = clean(label ?? '');
  if (says(spoken, written)) return spoken;
  return says(written, spoken) ? written : `${spoken} (${written})`;
}

const partsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}.,$₹%]+/gu) ?? [];

/** Whether one text has every word and number of another. */
function says(text: string, other: string): boolean {
  const parts = new Set(partsOf(text).map((p) => p.replace(/[.,]+$/, '')));
  return partsOf(other).every((p) => parts.has(p.replace(/[.,]+$/, '')));
}

/** Words of a press that takes something away. Those are left to you. */
const TAKES_AWAY = /^(delete|remove|disconnect|forget|erase|merge|revoke|undo|unlink|clear all)\b/i;

export const isYours = (control: Control, label: string): boolean =>
  Boolean(control.yours) || TAKES_AWAY.test(label);

/** Stands in the page for keys, logins and codes, which aren't read. */
const PRIVATE_LINE = '(Private: only they can see or change what is here.)';

/** One line for a control: `[4] field "Amount" = "45.00"`. */
export function controlLine(n: number, c: Control, label: string): string {
  const parts = [`[${n}] ${c.kind} "${short(label)}"`];
  if (c.kind === 'field' || c.kind === 'date') parts.push(`= "${short(c.value ?? '')}"`);
  if (c.kind === 'switch') parts.push(c.on ? 'on' : 'off');
  else if (c.on) parts.push('(chosen)');
  if (c.saves) parts.push('(saves)');
  if (isYours(c, label)) parts.push('(theirs)');
  if (c.busy) parts.push('(working)');
  else if (c.disabled) parts.push('(off for now)');
  return parts.join(' ');
}

interface Found {
  node: PageNode;
  words: string[];
}

export function readPage(): Page {
  const sheet = frontSheet();
  const layer = sheet ?? frontScreen();
  const front = layer?.node() ?? null;
  const root = sheet ? front : (appNode() ?? front);
  const hidden = outOfSight();
  const lines: (string | Found)[] = [];
  let drawn = false;

  const walk = (node: PageNode | string, inside: Found | null): void => {
    if (typeof node === 'string') return;
    const before = lines.length;
    read(node, inside);
    if (node === front) drawn = lines.length > before;
  };
  const read = (node: PageNode, inside: Found | null): void => {
    if (hidden.has(node) || node.getAttribute?.('aria-hidden') === 'true') return;
    const why = passedBy(node);
    if (why === 'private') lines.push(PRIVATE_LINE);
    if (why) return;
    const at = controlAt(node);
    // Something that only answers to a long press is read as what it says.
    const control = at?.kind === 'button' && !at.press ? undefined : at;
    let own = inside;
    if (control) {
      own = { node, words: [] };
      lines.push(own);
    }
    if (isText(node)) {
      const words = clean(textOf(node));
      if (!words) return;
      if (own) own.words.push(words);
      else lines.push(words);
      return;
    }
    // A pad's keys are one field to whoever types into it.
    if (control?.keys) return;
    for (const child of childrenOf(node)) walk(child, own);
  };
  if (root) walk(root, null);

  const controls: PageControl[] = [];
  const text = lines.slice(0, MAX_LINES).map((line) => {
    if (typeof line === 'string') return short(line);
    const control = controlAt(line.node);
    // Gone since the page was walked.
    if (!control) return '';
    // What a field or a date says on top of its name is what it holds.
    const holds = control.kind === 'field' || control.kind === 'date';
    const label = holds && control.label ? control.label : labelOf(control.label, line.words);
    const n = controls.length + 1;
    controls.push({ n, node: line.node, label });
    return controlLine(n, control, label);
  });
  if (lines.length > MAX_LINES) text.push('(more below)');
  return {
    front: `${sheet ? 'sheet' : 'page'} ${layer?.id ?? PAGE_LAYER}`,
    title: layer?.title ?? '',
    sheet: sheet !== null,
    drawn,
    text: text.filter(Boolean).join('\n'),
    controls,
  };
}

/** The control with this testID on the page in front. */
export function findById(page: Page, id: string): PageControl | undefined {
  return page.controls.find((c) => controlAt(c.node)?.id === id);
}

export interface Change {
  /** The field's testID, or what it says when it has none. */
  id: string;
  label: string;
  from: string;
  to: string;
}

type Values = ReadonlyMap<string, { label: string; value: string }>;

/** What the fields, switches and choices on the page in front hold. */
export function valuesNow(): Values {
  const values = new Map<string, { label: string; value: string }>();
  for (const { node, label } of readPage().controls) {
    const c = controlAt(node);
    if (!c || (c.kind === 'button' && c.on === undefined)) continue;
    const value = c.kind === 'field' || c.kind === 'date' ? (c.value ?? '') : c.on ? 'on' : 'off';
    values.set(c.id ?? label, { label, value });
  }
  return values;
}

/** What holds something else now than it did then. */
export function changedSince(before: Values): Change[] {
  const changes: Change[] = [];
  for (const [id, { label, value }] of valuesNow()) {
    const from = before.get(id)?.value;
    if (from !== undefined && from !== value) changes.push({ id, label, from, to: value });
  }
  return changes;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const rectOf = (node: PageNode | null | undefined): Rect | null =>
  node?.getBoundingClientRect?.() ?? null;

/** Room left around something that is scrolled to. */
const MARGIN = 24;

/** Scrolls whatever `node` is in until it can be seen. True when something moved. */
export function bringIntoView(node: PageNode): boolean {
  let moved = false;
  for (let up = node.parentNode; up; up = up.parentNode) {
    if (typeof up.getScrollResponder !== 'function') continue;
    const box = rectOf(up);
    const at = rectOf(node);
    if (!box || !at) continue;
    const sideways =
      (up.scrollWidth ?? 0) > box.width + 1 && (up.scrollHeight ?? 0) <= box.height + 1;
    if (sideways) {
      if (at.x >= box.x && at.x + at.width <= box.x + box.width) continue;
      const x = (up.scrollLeft ?? 0) + (at.x - box.x) - (box.width - at.width) / 2;
      up.scrollTo?.({ x: Math.max(0, x), animated: true });
    } else {
      if (at.y >= box.y + MARGIN && at.y + at.height <= box.y + box.height - MARGIN) continue;
      const max = Math.max(0, (up.scrollHeight ?? 0) - box.height);
      const from = up.scrollTop ?? 0;
      const y = from + (at.y - box.y) - (box.height - at.height) / 2;
      const to = Math.max(0, Math.min(max, y));
      if (Math.abs(to - from) < 1) continue;
      up.scrollTo?.({ y: to, animated: true });
    }
    moved = true;
  }
  return moved;
}

/** Scrolls the page in front by most of what it shows. False when there is nothing to scroll. */
export function scrollPage(way: 'down' | 'up'): boolean {
  const layer = frontSheet() ?? frontScreen();
  const root = layer?.node();
  if (!root) return false;
  let best: PageNode | null = null;
  let room = 0;
  const walk = (node: PageNode | string): void => {
    if (typeof node === 'string') return;
    if (typeof node.getScrollResponder === 'function') {
      const more = (node.scrollHeight ?? 0) - (rectOf(node)?.height ?? 0);
      if (more > room) {
        best = node;
        room = more;
      }
    }
    childrenOf(node).forEach(walk);
  };
  walk(root);
  const found = best as PageNode | null;
  if (!found) return false;
  const step = (rectOf(found)?.height ?? 0) * 0.8 * (way === 'down' ? 1 : -1);
  const from = found.scrollTop ?? 0;
  const to = Math.max(0, Math.min(room, from + step));
  if (Math.abs(to - from) < 1) return false;
  found.scrollTo?.({ y: to, animated: true });
  return true;
}
