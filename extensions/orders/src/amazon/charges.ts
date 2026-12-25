import type { LocalDate } from '@manaclaude/shared';
import { all, centsOf, dateOf, textOf } from '../read';
import { Problem } from '../shop';

/**
 * Amazon's own list of card charges, amazon.com/cpe/yourpayments/transactions.
 * It says what each charge took and which orders it paid for, which is what a
 * card statement has to be matched to. Amazon serves it in two forms: a page
 * with a form, and one with the same facts as data.
 */
export const CHARGES_URL = 'https://www.amazon.com/cpe/yourpayments/transactions';
export const CHARGES_DATA_URL =
  'https://www.amazon.com/payments-portal/data/iris/live/v1/data/manage/get-transactions';

export interface AmazonCharge {
  chargedOn: LocalDate;
  /** Positive cents. */
  amount: number;
  orderNumbers: string[];
  /** How Amazon names the shop: "AMZN Mktp US", "Prime Video". */
  label: string | null;
}

/** What to send for the next page. */
export type NextCharges =
  | { kind: 'form'; fields: Record<string, string> }
  | { kind: 'data'; key: unknown; token: string; locale: string; widget: string };

export interface ChargesPage {
  charges: AmazonCharge[];
  /** The oldest day on the page, refunds included. */
  oldest: LocalDate | null;
  next: NextCharges | null;
}

const ORDER_NUMBER =
  /(?<![A-Z0-9-])(?:[A-Z0-9]{3}-\d{7}-\d{7}|\d{4}-\d{6}-\d{7}|\d{19})(?![A-Z0-9-])/;

export function orderNumberIn(text: string): string | null {
  return ORDER_NUMBER.exec(text)?.[0] ?? null;
}

/** Paid from a gift card or points: nothing a card statement would show. */
const NOT_A_CARD = /gift\s*card|points|promotional/i;

interface Line {
  day: LocalDate | null;
  /** Negative for a charge, positive for a refund. */
  cents: number | null;
  method: string;
  orderNumbers: string[];
  label: string | null;
}

function pageOf(lines: readonly Line[], next: NextCharges | null): ChargesPage {
  const charges: AmazonCharge[] = [];
  let oldest: LocalDate | null = null;
  for (const l of lines) {
    if (!l.day || l.cents === null) continue;
    if (!oldest || l.day < oldest) oldest = l.day;
    if (l.cents >= 0 || l.orderNumbers.length === 0 || NOT_A_CARD.test(l.method)) continue;
    charges.push({
      chargedOn: l.day,
      amount: -l.cents,
      orderNumbers: [...new Set(l.orderNumbers)],
      label: l.label && !orderNumberIn(l.label) ? l.label : null,
    });
  }
  // Lines that nothing could be read from mean that the page is built another way now.
  if (lines.length > 0 && !oldest) throw new Problem('changed');
  return { charges, oldest, next };
}

export function readChargesPage(doc: Document): ChargesPage {
  const state = doc.querySelector<HTMLInputElement>("form input[name='ppw-widgetState']");
  const form = state?.closest('form');
  if (form && state) {
    const lines: Line[] = [];
    for (const day of form.querySelectorAll('div.apx-transaction-date-container')) {
      const date = dateOf(textOf(day));
      // The day's lines are in the next element.
      const list = day.nextElementSibling;
      if (!list) continue;
      for (const line of all(list, ['div.apx-transactions-line-item-component-container'])) {
        if (line.children.length === 0) continue;
        lines.push({ ...readLine(line), day: date });
      }
    }
    return pageOf(lines, nextForm(form, state));
  }
  const data = doc.querySelector('script#__NEXT_DATA__');
  if (data) return readFirstData(data.textContent ?? '', doc);
  if (/don.t have any transactions/i.test(textOf(doc.body)))
    return { charges: [], oldest: null, next: null };
  throw new Problem('changed', undefined, doc);
}

function readLine(line: Element): Omit<Line, 'day'> {
  const [head] = line.children;
  const method = textOf(head?.querySelector('span.a-size-base'));
  const amount = textOf(head?.querySelector('span.a-size-base-plus'));
  const orderNumbers: string[] = [];
  let label: string | null = null;
  for (const el of line.querySelectorAll('.a-span12')) {
    if (el.querySelector('.a-span12') || head?.contains(el)) continue;
    const text = textOf(el);
    const number = orderNumberIn(text);
    if (number) orderNumbers.push(number);
    else if (text) label ??= text;
  }
  return { cents: centsOf(amount), method, orderNumbers, label };
}

function nextForm(form: Element, state: HTMLInputElement): NextCharges | null {
  const button = form.querySelector<HTMLInputElement>(
    "input[type='submit'][name^='ppw-widgetEvent:DefaultNextPageNavigationEvent']",
  );
  if (!button || button.disabled) return null;
  return {
    kind: 'form',
    fields: {
      'ppw-widgetState': state.value,
      ie: form.querySelector<HTMLInputElement>("input[name='ie']")?.value ?? 'UTF-8',
      [button.name]: '',
    },
  };
}

// ---- The same list as data ----

type Json = Record<string, unknown>;

const at = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (v, key) => (v && typeof v === 'object' ? (v as Json)[key] : undefined),
    value,
  );
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function readList(list: unknown): Line[] {
  if (!Array.isArray(list)) throw new Problem('changed');
  return list.map((t) => {
    const orders = at(t, 'orderData');
    return {
      day: dateOf(str(at(t, 'formattedDate'))),
      cents: centsOf(str(at(t, 'formattedAmount'))),
      method: str(at(t, 'paymentMethodDisplayStringData', 'paymentMethodName')),
      orderNumbers: (Array.isArray(orders) ? orders : [])
        .map((o) => orderNumberIn(str(at(o, 'orderDisplayString'))))
        .filter((n) => n !== null),
      label: str(at(t, 'statementDescriptor')) || null,
    };
  });
}

function readFirstData(text: string, doc: Document): ChargesPage {
  let props: unknown;
  try {
    props = at(JSON.parse(text), 'props', 'pageProps');
  } catch {
    throw new Problem('changed', undefined, doc);
  }
  const state = at(props, 'state', 'transactionResponseState');
  const list = at(state, 'visibleTransactionResponse', 'transactionList');
  if (!Array.isArray(list)) throw new Problem('changed', undefined, doc);
  const key = at(state, 'lastEvaluatedPageKey');
  const token = str(at(props, 'token'));
  return pageOf(
    readList(list),
    at(state, 'hasMore') && key && token
      ? {
          kind: 'data',
          key,
          token,
          locale: str(at(props, 'request', 'locale')) || 'en_US',
          widget: str(at(props, 'request', 'widgetName')) || 'ViewTransactions',
        }
      : null,
  );
}

/** The answer to a request for a further page of data. */
export function readMoreData(text: string, asked: NextCharges & { kind: 'data' }): ChargesPage {
  let answer: unknown;
  try {
    answer = at(JSON.parse(text), 'displayResponse');
  } catch {
    throw new Problem('changed');
  }
  const lines = readList(at(answer, 'transactionsList'));
  const key = at(answer, 'lastEvaluatedKey');
  return pageOf(lines, key && lines.length > 0 ? { ...asked, key } : null);
}
