import {
  MISSING_COLUMNS,
  mapAmazonHeaders,
  parseAmazonOrders,
  readOrderDate,
  shipmentsOf,
} from '../amazonCsv';
import { AMAZON_FILE, OLD_AMAZON_FILE } from './fixtures';

/** Amazon's order history file, read on the phone. Every order and product is invented. */
describe('Amazon order file columns', () => {
  it('finds the columns of the current file loosely', () => {
    const header = AMAZON_FILE.split('\n')[0]!.split(',');
    const cols = mapAmazonHeaders(header)!;
    expect(header[cols.orderId]).toBe('Order ID');
    expect(header[cols.orderDate]).toBe('Order Date');
    expect(header[cols.title]).toBe('Product Name');
    expect(header[cols.lineTotal]).toBe('Total Owed');
    expect(header[cols.shipDate]).toBe('Ship Date');
    expect(header[cols.status]).toBe('Order Status');
  });

  it('takes other spellings and the older file', () => {
    expect(mapAmazonHeaders(['order_id', 'ORDER DATE', 'title', 'Item Total'])).toMatchObject({
      orderId: 0,
      orderDate: 1,
      title: 2,
      lineTotal: 3,
      unitPrice: -1,
    });
    expect(
      mapAmazonHeaders(['Amazon Order Id', 'Order Placed Date', 'Item Name', 'Unit Price']),
    ).toMatchObject({ orderId: 0, orderDate: 1, title: 2, lineTotal: -1, unitPrice: 3 });
  });

  it('refuses a file without an order id, a date, a product name or an amount', () => {
    expect(mapAmazonHeaders(['Order ID', 'Order Date', 'Product Name'])).toBeNull();
    expect(mapAmazonHeaders(['Order ID', 'Product Name', 'Total Owed'])).toBeNull();
    expect(mapAmazonHeaders(['Date', 'Description', 'Amount'])).toBeNull();
    expect(parseAmazonOrders('Date,Description,Amount\n2026-10-03,Corner Cafe,-4.50\n')).toEqual({
      orders: [],
      rows: 0,
      skipped: 0,
      error: MISSING_COLUMNS,
    });
  });

  it('reads the dates Amazon writes', () => {
    expect(readOrderDate('2026-10-28T15:04:05Z')).toBe('2026-10-28');
    expect(readOrderDate('2026-10-28T15:04:05.000Z')).toBe('2026-10-28');
    expect(readOrderDate('2026-10-28')).toBe('2026-10-28');
    expect(readOrderDate('10/28/2026')).toBe('2026-10-28');
    expect(readOrderDate('10/28/26')).toBe('2026-10-28');
    expect(readOrderDate('Not Available')).toBeNull();
    expect(readOrderDate('')).toBeNull();
  });
});

describe('grouping rows into orders', () => {
  it('makes one order per order number, newest first, with shipments when items shipped apart', () => {
    const r = parseAmazonOrders(AMAZON_FILE);
    expect(r.error).toBeNull();
    expect(r.rows).toBe(6);
    expect(r.skipped).toBe(1); // the cancelled row
    expect(r.orders).toEqual([
      {
        externalOrderId: '112-0000003-0000003',
        orderedOn: '2026-11-01',
        total: 1_620,
        currency: 'USD',
        items: [
          {
            title: 'Invented gel pen, pack of 4',
            quantity: 1,
            amount: 540,
            shippedOn: '2026-11-02',
          },
          { title: 'Invented note pad', quantity: 1, amount: 1_080, shippedOn: '2026-11-04' },
        ],
        shipments: [
          { chargedOn: '2026-11-02', amount: 540 },
          { chargedOn: '2026-11-04', amount: 1_080 },
        ],
      },
      {
        externalOrderId: '112-0000002-0000002',
        orderedOn: '2026-10-30',
        total: 1_599,
        currency: 'USD',
        items: [
          {
            title: 'Invented phone stand',
            quantity: 1,
            amount: 1_599,
            shippedOn: '2026-10-31',
          },
        ],
        shipments: [],
      },
      {
        externalOrderId: '112-0000001-0000001',
        orderedOn: '2026-10-28',
        total: 4_299,
        currency: 'USD',
        items: [
          {
            title: 'Invented desk lamp, warm white',
            quantity: 1,
            amount: 2_756,
            shippedOn: '2026-10-29',
          },
          {
            title: 'Invented cable pack',
            quantity: 2,
            amount: 1_543,
            shippedOn: '2026-10-29',
          },
        ],
        shipments: [],
      },
    ]);
  });

  it('works out line totals from unit prices in an older file', () => {
    const r = parseAmazonOrders(OLD_AMAZON_FILE);
    expect(r.error).toBeNull();
    expect(r.orders).toHaveLength(1);
    expect(r.orders[0]).toMatchObject({
      externalOrderId: '113-0000009-0000009',
      orderedOn: '2026-09-15',
      // (10.00 + 0.80) x 2 + 0.00 - 1.00 discount, then 5.00 + 0.40
      total: 2_060 + 540,
      items: [
        { title: 'Invented mug', quantity: 2, amount: 2_060 },
        { title: 'Invented coaster', quantity: 1, amount: 540 },
      ],
    });
  });

  it('asks for the file inside the zip', () => {
    expect(parseAmazonOrders('PK\u0003\u0004rest-of-zip').error).toMatch(/zip file/);
  });

  it('keeps one shipment list only for more than one ship day', () => {
    expect(
      shipmentsOf([
        { title: 'A', quantity: 1, amount: 100, shippedOn: '2026-11-01' },
        { title: 'B', quantity: 1, amount: 200, shippedOn: '2026-11-01' },
      ]),
    ).toEqual([]);
  });
});
