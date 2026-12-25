import { minorDigits, type CurrencyCode, type MinorUnits } from '@manaclaude/shared';

export type Cell = string | number | null | undefined;

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

function cellText(cell: Cell): string {
  if (cell === null || cell === undefined) return '';
  let text = String(cell);
  // A spreadsheet runs a cell that starts with one of these as a formula. A
  // bank's text is not ours to trust, so it goes in as text.
  if (/^[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * A table as CSV text. It starts with a byte order mark, without which Excel
 * shows ₹ and accents as other characters.
 */
export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  return `\uFEFF${[header, ...rows].map((r) => `${r.map(cellText).join(',')}\r\n`).join('')}`;
}

/** An amount as a spreadsheet reads it: -1234 in USD is "-12.34". Exact, with no floats. */
export function decimal(minor: MinorUnits, currency: CurrencyCode): string {
  const digits = minorDigits(currency);
  const size = String(Math.abs(minor)).padStart(digits + 1, '0');
  const sign = minor < 0 ? '-' : '';
  if (digits === 0) return `${sign}${size}`;
  return `${sign}${size.slice(0, -digits)}.${size.slice(-digits)}`;
}

/** "Dining out, November" as a file name: "dining-out-november". */
export function fileSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    // An accent is a character of its own by now; without it é is a plain e.
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'transactions';
}
