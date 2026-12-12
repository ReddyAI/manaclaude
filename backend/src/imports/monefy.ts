import {
  detectDateFormat,
  emptyRow,
  parseAmountText,
  parseCsvTable,
  parseDateWithFormat,
  type ParseResult,
  type ParsedAccount,
  type ParsedImportRow,
} from '@manaclaude/shared';
import { sha256Hex } from '../util/ids';

const HEADERS = [
  'date',
  'account',
  'category',
  'amount',
  'currency',
  'converted amount',
  'currency',
  'description',
];
const TRANSFER = /^(To|From) '(.+)'$/;
const OPENING_BALANCE = /^Initial balance '.+'$/;

export interface MonefyAccountLabel {
  name: string;
  originalName: string;
  currency: string;
}
export interface MonefyTransferPair {
  outLine: number;
  inLine: number;
}
export interface MonefyDetails {
  accounts: MonefyAccountLabel[];
  transfers: MonefyTransferPair[];
}

interface TransferLeg {
  row: ParsedImportRow;
  description: string;
  convertedAmount: number;
  convertedCurrency: string;
  direction: 'To' | 'From';
  other: string;
}

export function isMonefyCsv(text: string): boolean {
  const header = parseCsvTable(text, ',')[0] ?? [];
  return (
    header.length === HEADERS.length &&
    header.every((cell, i) => cell.trim().toLowerCase() === HEADERS[i])
  );
}

export function isMonefySpecialCategory(category: string | null): boolean {
  return !!category && (TRANSFER.test(category) || OPENING_BALANCE.test(category));
}

// The shared date parser already supports slash-separated two-digit years.
function dateText(value: string): string {
  return value.trim().replace(/^(\d{1,2})-(\d{1,2})-(\d{2})$/, '$1/$2/$3');
}

function monefyAmount(text: string, currency: string) {
  // Comma groups and nonbreaking-space groups occur in exported amounts.
  // Match group widths before letting the shared reader strip separators.
  return /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:[\u00a0\u202f]\d{3})+)(?:\.\d+)?$/.test(text)
    ? parseAmountText(text, currency)
    : null;
}

function pairTransfers(legs: TransferLeg[]) {
  const pairs: MonefyTransferPair[] = [];
  const paired = new Set<number>();
  const pair = (out: TransferLeg, into: TransferLeg) => {
    pairs.push({ outLine: out.row.line, inLine: into.row.line });
    paired.add(out.row.line);
    paired.add(into.row.line);
  };
  // Prefer exact original amounts. The second pass uses only the export's
  // own common currency as evidence for otherwise unmatched FX legs.
  pairByValue(legs, false, pair);
  pairByValue(
    legs.filter((l) => !paired.has(l.row.line)),
    true,
    pair,
  );
  return { pairs, paired };
}

function pairByValue(
  legs: TransferLeg[],
  fx: boolean,
  pair: (out: TransferLeg, into: TransferLeg) => void,
) {
  const groups = new Map<string, { out: TransferLeg[]; into: TransferLeg[] }>();
  for (const leg of legs) {
    const { row } = leg;
    if (
      fx &&
      (Math.sign(leg.convertedAmount) !== Math.sign(row.amount) ||
        (leg.convertedCurrency === row.currency && leg.convertedAmount !== row.amount))
    )
      continue;
    const outbound = leg.direction === 'To';
    const key = JSON.stringify([
      outbound ? row.accountName : leg.other,
      outbound ? leg.other : row.accountName,
      row.date,
      fx ? leg.convertedCurrency : row.currency,
      Math.abs(fx ? leg.convertedAmount : row.amount),
    ]);
    const group = groups.get(key) ?? { out: [], into: [] };
    (outbound ? group.out : group.into).push(leg);
    groups.set(key, group);
  }
  const sameValue = (side: TransferLeg[]) =>
    side.every(
      (l) => l.row.currency === side[0]!.row.currency && l.row.amount === side[0]!.row.amount,
    );
  const match = (out: TransferLeg[], into: TransferLeg[]) => {
    if (!out.length || out.length !== into.length) return;
    // Multiple different originals can round to the same converted value.
    // Only interchangeable copies may be paired by file order.
    if (
      fx &&
      (out[0]!.row.currency === into[0]!.row.currency || !sameValue(out) || !sameValue(into))
    )
      return;
    out.forEach((leg, i) => pair(leg, into[i]!));
  };
  for (const { out, into } of groups.values()) {
    if (out.length === 1 && into.length === 1) {
      match(out, into);
      continue;
    }
    // A repeated amount may represent several real transfers. Only use equal
    // description groups. Identical copies keep their multiplicity in file order.
    const byDescription = new Map<string, { out: TransferLeg[]; into: TransferLeg[] }>();
    for (const leg of [...out, ...into]) {
      const group = byDescription.get(leg.description) ?? { out: [], into: [] };
      (leg.direction === 'To' ? group.out : group.into).push(leg);
      byDescription.set(leg.description, group);
    }
    for (const group of byDescription.values()) match(group.out, group.into);
  }
}

function assignAccountLabels(rows: ParsedImportRow[]) {
  const currencies = new Map<string, Set<string>>();
  for (const row of rows) {
    const variants = currencies.get(row.accountName!) ?? new Set<string>();
    variants.add(row.currency!);
    currencies.set(row.accountName!, variants);
  }
  const names = new Set(currencies.keys());
  const labels: MonefyAccountLabel[] = [];
  const nameFor = new Map<string, Map<string, string>>();
  for (const [originalName, variants] of currencies) {
    const byCurrency = new Map<string, string>();
    nameFor.set(originalName, byCurrency);
    for (const currency of variants) {
      let name = originalName;
      if (variants.size > 1) {
        const base = `${originalName} (${currency})`;
        name = base;
        let suffix = 2;
        while (names.has(name)) name = `${base} [${suffix++}]`;
        names.add(name);
      }
      byCurrency.set(currency, name);
      labels.push({ name, originalName, currency });
    }
  }
  for (const row of rows) row.accountName = nameFor.get(row.accountName!)!.get(row.currency!)!;
  return labels;
}

/** Positional columns matter: the two currency headers refer to different amounts. */
export async function parseMonefyCsv(
  text: string,
  preferDayFirst?: boolean,
): Promise<ParseResult & { monefy: MonefyDetails }> {
  const body = parseCsvTable(text, ',').slice(1);
  const dates = body.map((row) => dateText(row[0] ?? ''));
  // Invalid rows must not prevent otherwise valid rows from appearing in the preview.
  const validDates = dates.filter((value) => detectDateFormat([value]).format !== null);
  const detection = detectDateFormat(validDates, { preferDayFirst });
  const result: ParseResult = {
    format: 'csv',
    rows: [],
    accounts: [],
    errors: [],
    warnings: [
      'Monefy: original amounts are imported once. Converted amounts are retained in notes; they are not additional transactions.',
      'New Monefy accounts are history-only accounts with unknown balances, excluded from net worth. Map them to existing accounts when appropriate.',
    ],
    dateFormat: detection.format,
    dateFormatAmbiguous: detection.ambiguous,
  };
  if (detection.ambiguous) {
    result.warnings.push(
      `Monefy dates are ambiguous; preview uses ${detection.format}. Confirm day-first or month-first before saving.`,
    );
  }
  const occurrences = new Map<string, number>();
  const legs: TransferLeg[] = [];
  for (const [index, cells] of body.entries()) {
    const line = index + 2;
    const fail = (message: string) => result.errors.push({ line, message });
    if (cells.length !== HEADERS.length) {
      fail('Expected all eight Monefy columns.');
      continue;
    }
    const [rawDate, account, category, rawAmount, rawCurrency, converted, rawConvertedCurrency] =
      cells.map((cell) => cell.trim());
    const description = cells[7]!;
    const date = detection.format
      ? parseDateWithFormat(dateText(rawDate!), detection.format)
      : null;
    const currency = rawCurrency!.toUpperCase();
    const convertedCurrency = rawConvertedCurrency!.toUpperCase();
    if (!date) {
      fail('Cannot read this Monefy date consistently with the rest of the file.');
      continue;
    }
    if (!account || !category || !/^[A-Z]{3}$/.test(currency)) {
      fail('Monefy rows need an account, category and three-letter original currency.');
      continue;
    }
    if (OPENING_BALANCE.test(category)) {
      fail('Monefy opening balances need to be set in the account details.');
      continue;
    }
    if (/^transfer(?:\s|$)/i.test(category)) {
      fail('Monefy transfer rows need a reciprocal To and From account marker.');
      continue;
    }
    const amount = monefyAmount(rawAmount!, currency);
    if (amount === null || !Number.isSafeInteger(amount)) {
      fail('Cannot read the original Monefy amount.');
      continue;
    }
    const convertedAmount = monefyAmount(converted!, convertedCurrency);
    if (
      !/^[A-Z]{3}$/.test(convertedCurrency) ||
      convertedAmount === null ||
      !Number.isSafeInteger(convertedAmount)
    ) {
      fail('Cannot read the converted Monefy amount or currency.');
      continue;
    }
    const transfer = TRANSFER.exec(category);
    if (
      transfer &&
      (transfer[2] === account || (transfer[1] === 'To' ? amount >= 0 : amount <= 0))
    ) {
      fail('A Monefy transfer needs money out of one account and into another.');
      continue;
    }
    const row = emptyRow(line, date, amount);
    row.accountName = account;
    row.currency = currency;
    row.categoryName = transfer ? null : category;
    row.rawName = description.trim() || category;
    row.notes = `${description}${description ? '\n\n' : ''}Monefy category: ${category}\nMonefy converted amount: ${converted} ${convertedCurrency}`;
    // Keep original names and the file category in the original identity.
    const identity = JSON.stringify([account, date, amount, currency, category, description]);
    const occurrence = (occurrences.get(identity) ?? 0) + 1;
    occurrences.set(identity, occurrence);
    row.externalId = `monefy:${await sha256Hex(new TextEncoder().encode(`${identity}|${occurrence}`))}`;
    if (transfer) {
      row.transferHint = true;
      row.kindHint = 'transfer';
      legs.push({
        row,
        description,
        convertedAmount,
        convertedCurrency,
        direction: transfer[1] as TransferLeg['direction'],
        other: transfer[2]!,
      });
    }
    result.rows.push(row);
  }
  // Name variants reflect the entire file, including unresolved transfer legs.
  // Filtering dates or leaving a leg out must not rename the other rows.
  const labels = [...result.rows];
  const { pairs, paired } = pairTransfers(legs);
  result.rows = labels.filter((r) => {
    if (!r.transferHint || paired.has(r.line)) return true;
    result.errors.push({
      line: r.line,
      message:
        'Monefy transfer needs an unambiguous opposite row on the same date with matching original amounts or matching conversions in a common currency.',
    });
    return false;
  });
  const accounts = assignAccountLabels(labels);
  result.accounts = accounts.map(({ name, currency }): ParsedAccount => ({
    name,
    currency,
    type: 'other_asset',
    mask: null,
    balance: null,
    balanceDate: null,
  }));
  if (accounts.some((a) => a.name !== a.originalName))
    result.warnings.push(
      'Monefy account names with several original currencies have one import destination per currency.',
    );
  return { ...result, monefy: { accounts, transfers: pairs } };
}
