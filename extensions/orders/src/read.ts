import type { LocalDate } from '@manaclaude/shared';

/** Small readers for text on a shop's page. All of them answer null for what they can't read. */

/** The visible text of an element, on one line. */
export function textOf(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The first element any of the selectors finds, in the order of the selectors. */
export function first(root: ParentNode, selectors: readonly string[]): Element | null {
  for (const s of selectors) {
    const el = root.querySelector(s);
    if (el) return el;
  }
  return null;
}

/** Everything the first selector that finds something finds, without elements inside another one. */
export function all(root: ParentNode, selectors: readonly string[]): Element[] {
  for (const s of selectors) {
    const found = [...root.querySelectorAll(s)];
    if (found.length > 0) return found.filter((el) => !el.parentElement?.closest(s));
  }
  return [];
}

/** "$1,234.56" is 123456, "-$25.82" and "($25.82)" are negative, "FREE" is 0. */
export function centsOf(text: string): number | null {
  const plain = text.replace(/\u2212/g, '-').trim();
  if (/^free$/i.test(plain)) return 0;
  const m = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/.exec(plain);
  if (!m) return null;
  const cents = Number(m[1]!.replaceAll(',', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return null;
  const before = plain.slice(0, m.index);
  return /-/.test(before) || (/\(/.test(before) && plain.endsWith(')')) ? -cents : cents;
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

/** "November 5, 2026", "Nov 5, 2026" or "Ordered on 5 November 2026" as 2026-11-05. */
export function dateOf(text: string): LocalDate | null {
  const us = /\b([a-z]{3,9})\.? (\d{1,2}),? (\d{4})\b/i.exec(text);
  const other = us ? null : /\b(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})\b/i.exec(text);
  const [name, day, year] = us
    ? [us[1]!, us[2]!, us[3]!]
    : other
      ? [other[2]!, other[1]!, other[3]!]
      : ['', '', ''];
  const month = MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  if (month === 0) return null;
  const date = `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
  // A day the month doesn't have moves on to the next month.
  return new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date ? date : null;
}

/** The calendar day of a moment, where the person is. */
export function dayOf(moment: string | Date): LocalDate | null {
  const d = typeof moment === 'string' ? new Date(moment) : moment;
  if (Number.isNaN(d.getTime())) return null;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
