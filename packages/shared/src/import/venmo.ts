import type { LocalDate, MinorUnits } from '../model/common';
import { formatMoney } from '../money/format';
import { parseAmountText } from './amount';
import { parseCsvTable } from './csv';
import type { StatementCheck } from './statement';
import { emptyRow, type ParsedAlsoRow, type ParsedImportRow, type ParseResult } from './types';

/**
 * Venmo's own statement (the CSV on its website, a month at a time). Two lines
 * of title come before the header, lines without a date hold the balances,
 * amounts are written "- $12.00" and "+ $5.00", and times are in UTC.
 *
 * Three things happen in it:
 * - money moves between you and a person or a shop through the Venmo balance
 * - money moves between Venmo and your bank ("Standard Transfer")
 * - Venmo takes a payment straight from a bank or card (`Funding Source`). It
 *   never touches the balance, and the bank lists it too ("VENMO PAYMENT
 *   1029384"), so such a row has `paidWith`. The Worker puts its name and note
 *   on the bank's line. Without one, it saves the payment with the transfer
 *   that paid for it, and that transfer takes the bank's line once it arrives.
 */

const COLUMNS = {
  id: 'id',
  at: 'datetime',
  type: 'type',
  status: 'status',
  note: 'note',
  from: 'from',
  to: 'to',
  total: 'amount (total)',
  fee: 'amount (fee)',
  source: 'funding source',
  destination: 'destination',
  opening: 'beginning balance',
  closing: 'ending balance',
} as const;
type Column = keyof typeof COLUMNS;

/** Without these it isn't Venmo's statement. */
const NEEDED: readonly Column[] = ['at', 'type', 'status', 'note', 'from', 'to', 'total'];
/** The header is one of the first lines, below the title. */
const HEADER_WITHIN = 10;
/** Plenty for those lines. */
const HEAD_CHARS = 5_000;

export const VENMO_ACCOUNT = 'Venmo';
const CURRENCY = 'USD';

/** It never happened, or hasn't yet. A later statement has it once it does. */
const DID_NOT_GO_THROUGH = /pending|cancel|fail|declin|denied|expired|void/i;
/** Your own money moving between Venmo and a bank. */
const OWN_TRANSFER = /transfer|add(ed)? (funds|money)|cash ?out|top.?up/i;
const VENMO_BALANCE = /^venmo balance$/i;

const ID = 'venmo:';
/** Whether a stored transaction came from a Venmo statement. */
export function isVenmoId(externalId: string | null | undefined): boolean {
  return externalId?.startsWith(ID) ?? false;
}

function headerIn(table: readonly string[][]): number {
  return table.slice(0, HEADER_WITHIN).findIndex((row) => {
    const names = new Set(row.map((c) => c.trim().toLowerCase()));
    return NEEDED.every((c) => names.has(COLUMNS[c]));
  });
}

export function isVenmoCsv(text: string): boolean {
  return headerIn(parseCsvTable(text.slice(0, HEAD_CHARS), ',')) >= 0;
}

export interface VenmoStatement extends ParseResult {
  periodStart: LocalDate | null;
  periodEnd: LocalDate | null;
  /** Null when the file has no balances. */
  check: StatementCheck | null;
}

/** The day it was where you are. UTC when the time zone is not a known one. */
function dayIn(timeZone: string): (at: Date) => LocalDate {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
  } catch {
    format = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
  }
  return (at) => {
    const parts = new Map(format.formatToParts(at).map((p) => [p.type, p.value]));
    return `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}`;
  };
}

function timeOf(text: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null;
  const at = new Date(/(Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`);
  return Number.isNaN(at.getTime()) ? null : at;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

interface Line {
  line: number;
  id: string;
  date: LocalDate;
  type: string;
  note: string;
  from: string;
  to: string;
  total: MinorUnits;
  fee: MinorUnits;
  /** Your own money moving between Venmo and a bank. */
  own: boolean;
  /** The bank or card on the other side; null when it was the Venmo balance. */
  bank: string | null;
}

/** Your side of it. "Payment": From pays To. "Charge": From asked, and To paid. */
function yourSide(l: Line): string | null {
  const payer = /^payment$/i.test(l.type) ? l.from : /^charge$/i.test(l.type) ? l.to : null;
  if (payer === null) return null;
  return l.total < 0 ? payer : payer === l.from ? l.to : l.from;
}

/** The name on your side of most payments between people. */
function ownName(lines: readonly Line[]): string | null {
  const seen = new Map<string, number>();
  for (const l of lines) {
    const mine = yourSide(l);
    if (mine) seen.set(mine, (seen.get(mine) ?? 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** The person or the shop. */
function otherSide(l: Line, you: string | null): string {
  const mine = yourSide(l);
  if (mine !== null) return mine === l.from ? l.to : l.from;
  const sides = l.total < 0 ? [l.to, l.from] : [l.from, l.to];
  return sides.find((name) => name && name !== you) ?? '';
}

export function parseVenmoCsv(text: string, options: { timeZone?: string } = {}): VenmoStatement {
  const table = parseCsvTable(text, ',');
  const head = headerIn(table);
  const names = (table[head] ?? []).map((c) => c.trim().toLowerCase());
  const day = dayIn(options.timeZone ?? 'UTC');
  const errors: ParseResult['errors'] = [];
  const warnings: string[] = [];

  let opening: MinorUnits | null = null;
  let closing: MinorUnits | null = null;
  let leftOut = 0;
  const lines: Line[] = [];
  for (const [i, row] of table.entries()) {
    if (i <= head) continue;
    const cell = (c: Column) => oneLine(row[names.indexOf(COLUMNS[c])] ?? '');
    const money = (c: Column) => parseAmountText(cell(c), CURRENCY);
    opening ??= money('opening');
    closing = money('closing') ?? closing;
    // The balances and the small print are on lines without a date.
    if (!cell('at') && !cell('total')) continue;
    if (DID_NOT_GO_THROUGH.test(cell('status'))) {
      leftOut += 1;
      continue;
    }
    const at = timeOf(cell('at'));
    const total = money('total');
    if (!at || total === null) {
      errors.push({ line: i + 1, message: 'Missing or unreadable date or amount.' });
      continue;
    }
    if (total === 0) continue;
    const type = cell('type');
    const own = OWN_TRANSFER.test(type);
    // A payment comes out of its source; money you move goes to its destination.
    const bank = cell(total < 0 !== own ? 'source' : 'destination');
    lines.push({
      line: i + 1,
      id: cell('id'),
      date: day(at),
      type,
      note: cell('note'),
      from: cell('from'),
      to: cell('to'),
      total,
      fee: Math.abs(money('fee') ?? 0),
      own,
      bank: bank && !VENMO_BALANCE.test(bank) ? bank : null,
    });
  }

  // The file doesn't say whether a fee is inside the total or comes on top of it. Its
  // balances do: take the reading that adds up.
  const moved = (l: Line, onTop: boolean) => (onTop ? l.total - l.fee : l.total);
  const throughBalance = lines.filter((l) => l.own || !l.bank);
  const change = (onTop: boolean) => throughBalance.reduce((sum, l) => sum + moved(l, onTop), 0);
  const expected = opening === null || closing === null ? null : closing - opening;
  const feeOnTop = expected !== null && change(false) !== expected && change(true) === expected;
  const computedClosing = opening === null ? null : opening + change(feeOnTop);

  const you = ownName(lines);
  const rows = lines.map((l): ParsedImportRow => {
    const amount = moved(l, feeOnTop);
    const away = l.total < 0;
    const paidWith = l.own ? null : l.bank;
    // What a bank paid by itself has the fee in it on its own list too.
    const fee = paidWith ? 0 : l.fee;
    const also: ParsedAlsoRow[] = [];
    if (fee)
      also.push({
        part: 'fee',
        amount: -fee,
        rawName: 'Venmo fee',
        name: 'Venmo fee',
        categoryName: 'Fees',
        kindHint: null,
      });
    if (paidWith)
      also.push({
        part: 'bank',
        amount: -amount,
        rawName: `Venmo Transfer ${away ? 'from' : 'to'} ${paidWith}`,
        name: `Transfer ${away ? 'from' : 'to'} ${paidWith}`,
        categoryName: null,
        kindHint: 'transfer',
      });
    const row: ParsedImportRow = {
      ...emptyRow(l.line, l.date, amount + fee),
      currency: CURRENCY,
      accountName: VENMO_ACCOUNT,
      externalId: l.id ? ID + l.id : null,
      ...(paidWith ? { paidWith } : {}),
      ...(also.length > 0 ? { also } : {}),
    };
    if (l.own) {
      const where = `${away ? 'to' : 'from'} ${l.bank ?? 'your bank'}`;
      return {
        ...row,
        rawName: `Venmo ${l.type} ${where}`,
        name: `Transfer ${where}`,
        notes: l.note || null,
        transferHint: true,
        kindHint: 'transfer',
      };
    }
    const other = otherSide(l, you);
    const included =
      paidWith && l.fee ? `Includes a fee of ${formatMoney(l.fee, CURRENCY)}.` : null;
    return {
      ...row,
      rawName: other ? `Venmo ${away ? 'to' : 'from'} ${other}` : `Venmo ${l.type}`.trim(),
      name: other || l.note || `Venmo ${l.type}`.trim(),
      notes: [l.note, included].filter(Boolean).join('\n\n') || null,
    };
  });

  if (leftOut > 0)
    warnings.push(
      leftOut === 1
        ? "1 payment didn't go through, or hasn't yet, and is left out."
        : `${leftOut} payments didn't go through, or haven't yet, and are left out.`,
    );
  const days = lines.map((l) => l.date).sort();
  const last = days.at(-1) ?? null;
  return {
    format: 'csv',
    rows,
    accounts:
      rows.length > 0
        ? [
            {
              name: VENMO_ACCOUNT,
              type: 'checking',
              currency: CURRENCY,
              mask: null,
              balance: closing,
              balanceDate: last,
            },
          ]
        : [],
    errors,
    warnings,
    dateFormat: 'YYYY-MM-DD',
    dateFormatAmbiguous: false,
    periodStart: days[0] ?? null,
    periodEnd: last,
    check:
      expected === null
        ? null
        : {
            openingBalance: opening,
            closingBalance: closing,
            computedClosing,
            balances: computedClosing === closing,
          },
  };
}
