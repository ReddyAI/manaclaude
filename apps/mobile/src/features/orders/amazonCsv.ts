import {
  parseAmountText,
  parseCsvTable,
  parseDateWithFormat,
  todayLocal,
  type CurrencyCode,
  type LocalDate,
  type MinorUnits,
  type OrderImportItem,
  type OrderItem,
  type OrderShipment,
} from '@manaclaude/shared';

/**
 * Amazon's own order-history file: Amazon account > Request your data > Your
 * Orders. It comes as a zip; the file inside is usually
 * Retail.OrderHistory.1.csv, one row per item. Read here on the device; only
 * order numbers, dates, item names and amounts go to the Worker (never
 * addresses or payment details, which the file also holds).
 */

/** Where each field is in the file. -1 when the file does not have it. */
export interface AmazonColumns {
  orderId: number;
  orderDate: number;
  title: number;
  /** The line total with tax, shipping and discounts ("Total Owed", or "Item Total" in older files). */
  lineTotal: number;
  unitPrice: number;
  unitTax: number;
  shipping: number;
  discounts: number;
  quantity: number;
  shipDate: number;
  currency: number;
  status: number;
}

const ALIASES: Record<keyof AmazonColumns, string[]> = {
  orderId: ['orderid', 'ordernumber', 'amazonorderid'],
  orderDate: ['orderdate', 'orderplaceddate', 'dateordered', 'orderdateutc'],
  title: ['productname', 'title', 'itemname', 'itemtitle', 'productdescription', 'description'],
  lineTotal: ['totalowed', 'itemtotal', 'totalcharged', 'linetotal'],
  unitPrice: ['unitprice', 'purchasepriceperunit', 'priceperunit', 'itemprice', 'price'],
  unitTax: ['unitpricetax', 'itemtax', 'tax'],
  shipping: ['shippingcharge', 'shipping'],
  discounts: ['totaldiscounts', 'discounts', 'discount'],
  quantity: ['quantity', 'qty', 'originalquantity'],
  shipDate: ['shipdate', 'shipmentdate', 'shippeddate'],
  currency: ['currency', 'purchasepricecurrency'],
  status: ['orderstatus', 'status'],
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

export const MISSING_COLUMNS =
  "This doesn't look like Amazon's order history file. It needs an order ID, an order date, a product name and an amount column. Use Retail.OrderHistory.1.csv from the Your Orders folder of the zip Amazon sends.";

/**
 * Finds the columns by their headers, loosely: case, spaces and punctuation
 * don't matter, and older and newer names both work. null when the file
 * lacks an order id, a date, a product name or any amount.
 */
export function mapAmazonHeaders(headers: readonly string[]): AmazonColumns | null {
  const names = headers.map(norm);
  const find = (aliases: string[]) => {
    for (const a of aliases) {
      const i = names.indexOf(a);
      if (i >= 0) return i;
    }
    return -1;
  };
  const cols = Object.fromEntries(
    (Object.keys(ALIASES) as (keyof AmazonColumns)[]).map((k) => [k, find(ALIASES[k])]),
  ) as unknown as AmazonColumns;
  if (cols.orderId < 0) cols.orderId = names.findIndex((n) => n.includes('orderid'));
  if (cols.orderId < 0 || cols.orderDate < 0 || cols.title < 0) return null;
  if (cols.lineTotal < 0 && cols.unitPrice < 0) return null;
  return cols;
}

/** "2026-11-03T15:04:05Z" (the device's own day), "2026-11-03", "11/03/2026" or "11/03/26". */
export function readOrderDate(raw: string | undefined): LocalDate | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d/.test(value) && /(Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return todayLocal(d);
  }
  for (const f of [
    'YYYY-MM-DD',
    'MM/DD/YYYY',
    'MM/DD/YY',
    'DD-MMM-YYYY',
    'MMM DD, YYYY',
  ] as const) {
    const d = parseDateWithFormat(value, f);
    if (d) return d;
  }
  return null;
}

function amount(raw: string | undefined, currency: CurrencyCode): MinorUnits | null {
  // Some exports wrap numbers in single quotes ("'-2.00'").
  const value = (raw ?? '').trim().replace(/^'+|'+$/g, '');
  if (!value || /^not\s/i.test(value)) return null;
  return parseAmountText(value, currency);
}

export interface AmazonParseResult {
  orders: OrderImportItem[];
  /** Item rows read. */
  rows: number;
  /** Rows left out: cancelled, or with no order number, date or amount. */
  skipped: number;
  /** Set when the file can't be used at all. */
  error: string | null;
}

interface Building {
  externalOrderId: string;
  orderedOn: LocalDate;
  currency: CurrencyCode;
  items: OrderItem[];
}

/**
 * Reads the file and groups its item rows into orders. Each item's amount is
 * its line total; the order total is their sum. When an order's items shipped
 * on different days, each day's items make one shipment, because Amazon
 * charges the card as each package ships.
 */
export function parseAmazonOrders(text: string): AmazonParseResult {
  const empty = (error: string): AmazonParseResult => ({ orders: [], rows: 0, skipped: 0, error });
  if (text.startsWith('PK'))
    return empty(
      'This is the zip file Amazon sent. Open it first and choose Retail.OrderHistory.1.csv from its Your Orders folder.',
    );
  const table = parseCsvTable(text, ',');
  const [header, ...body] = table;
  const cols = header ? mapAmazonHeaders(header) : null;
  if (!cols) return empty(MISSING_COLUMNS);
  const cell = (row: string[], i: number) => (i >= 0 ? row[i] : undefined);
  const byId = new Map<string, Building>();
  let skipped = 0;
  for (const row of body) {
    const id = (cell(row, cols.orderId) ?? '').trim();
    const orderedOn = readOrderDate(cell(row, cols.orderDate));
    const status = (cell(row, cols.status) ?? '').toLowerCase();
    const title = (cell(row, cols.title) ?? '').trim().replace(/\s+/g, ' ');
    const currencyCell = (cell(row, cols.currency) ?? '').trim().toUpperCase();
    const currency = /^[A-Z]{3}$/.test(currencyCell) ? currencyCell : 'USD';
    if (!id || !orderedOn || status.includes('cancel')) {
      skipped += 1;
      continue;
    }
    const quantity = Math.max(1, Number.parseInt(cell(row, cols.quantity) ?? '1', 10) || 1);
    let line = amount(cell(row, cols.lineTotal), currency);
    if (line === null) {
      const unit = amount(cell(row, cols.unitPrice), currency);
      if (unit !== null) {
        const tax = amount(cell(row, cols.unitTax), currency) ?? 0;
        const shipping = amount(cell(row, cols.shipping), currency) ?? 0;
        const discounts = Math.abs(amount(cell(row, cols.discounts), currency) ?? 0);
        line = (unit + tax) * quantity + shipping - discounts;
      }
    }
    if (line === null || line < 0) {
      skipped += 1;
      continue;
    }
    const order = byId.get(id) ?? { externalOrderId: id, orderedOn, currency, items: [] };
    if (orderedOn < order.orderedOn) order.orderedOn = orderedOn;
    order.items.push({
      title: (title || 'Item').slice(0, 300),
      quantity,
      amount: line,
      shippedOn: readOrderDate(cell(row, cols.shipDate)),
    });
    byId.set(id, order);
  }
  const orders: OrderImportItem[] = [];
  for (const o of byId.values()) {
    const total = o.items.reduce((s, i) => s + i.amount, 0);
    if (total <= 0) {
      skipped += o.items.length;
      continue;
    }
    orders.push({ ...o, total, shipments: shipmentsOf(o.items) });
  }
  orders.sort((a, b) => b.orderedOn.localeCompare(a.orderedOn));
  return {
    orders,
    rows: body.length,
    skipped,
    error: orders.length === 0 ? 'No orders with an amount were found in this file.' : null,
  };
}

/** One shipment per ship day, only when the items went out on more than one day. */
export function shipmentsOf(items: readonly OrderItem[]): OrderShipment[] {
  const days = new Map<LocalDate, MinorUnits>();
  for (const i of items) {
    if (!i.shippedOn) continue;
    days.set(i.shippedOn, (days.get(i.shippedOn) ?? 0) + i.amount);
  }
  if (days.size < 2) return [];
  return [...days.entries()]
    .filter(([, a]) => a > 0)
    .map(([chargedOn, a]) => ({ chargedOn, amount: a }))
    .sort((a, b) => a.chargedOn.localeCompare(b.chargedOn));
}
