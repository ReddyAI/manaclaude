/**
 * Keyboard shortcuts for the desktop transactions table (web only). This file
 * only turns a key press into an action; useTableKeys.ts listens for the keys
 * and TransactionsTable.tsx carries the actions out.
 */

export type TableKeyAction =
  'down' | 'up' | 'open' | 'toggle' | 'review' | 'category' | 'search' | 'escape' | 'help';

/** The parts of a DOM KeyboardEvent this file reads. */
export interface KeyPress {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** Where focus was when the key was pressed. */
  target?: unknown;
}

const KEYS: Readonly<Record<string, TableKeyAction>> = {
  j: 'down',
  ArrowDown: 'down',
  k: 'up',
  ArrowUp: 'up',
  Enter: 'open',
  x: 'toggle',
  r: 'review',
  c: 'category',
  '/': 'search',
  Escape: 'escape',
  '?': 'help',
};

/** The list shown in the help overlay, in the order people learn them. */
export const TABLE_SHORTCUTS: readonly { keys: string; does: string }[] = [
  { keys: 'j / ↓', does: 'Next transaction' },
  { keys: 'k / ↑', does: 'Previous transaction' },
  { keys: 'Enter', does: 'Open the highlighted transaction' },
  { keys: 'x', does: 'Select or unselect it' },
  { keys: 'r', does: 'Mark reviewed (the selection, or the highlighted one; again to undo)' },
  { keys: 'c', does: 'Change its category' },
  { keys: '/', does: 'Search' },
  { keys: 'Esc', does: 'Clear the selection or close' },
  { keys: '?', does: 'Show these shortcuts' },
];

interface ElementLike {
  tagName?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (name: string) => string | null;
}

const asElement = (target: unknown): ElementLike | null =>
  typeof target === 'object' && target !== null ? (target as ElementLike) : null;

/** Focus is somewhere the person types: keys belong to that field. */
export function isTextEntry(target: unknown): boolean {
  const el = asElement(target);
  if (!el) return false;
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Focus is on a button or link, where Enter already presses it. */
function pressesOnEnter(target: unknown): boolean {
  const el = asElement(target);
  if (!el) return false;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'BUTTON' || tag === 'A') return true;
  const role = el.getAttribute?.('role');
  return role === 'button' || role === 'link' || role === 'checkbox';
}

/**
 * The table action for a key press, or null when the key is not a shortcut,
 * a modifier (Ctrl, Cmd, Alt) is held, or focus is in a text field.
 */
export function tableKeyAction(press: KeyPress): TableKeyAction | null {
  if (press.ctrlKey || press.metaKey || press.altKey) return null;
  if (isTextEntry(press.target)) return null;
  const action = KEYS[press.key] ?? null;
  if (action === 'open' && pressesOnEnter(press.target)) return null;
  return action;
}

/**
 * The row to highlight after moving one step. With nothing highlighted, down
 * starts at the first row and up at the last; the ends do not wrap around.
 */
export function moveHighlight(current: number | null, step: 1 | -1, count: number): number | null {
  if (count <= 0) return null;
  if (current === null || current < 0 || current >= count) return step > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + step));
}
