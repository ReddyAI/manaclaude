/**
 * Invented Amazon order history files, shaped like Retail.OrderHistory.1.csv
 * (one row per item). No real order, product or address.
 */
const HEADER =
  'Website,Order ID,Order Date,Purchase Order Number,Currency,Unit Price,Unit Price Tax,Shipping Charge,Total Discounts,Total Owed,Shipment Item Subtotal,Shipment Item Subtotal Tax,ASIN,Product Condition,Quantity,Payment Instrument Type,Order Status,Shipment Status,Ship Date,Shipping Option,Shipping Address,Billing Address,Carrier Name & Tracking Number,Product Name,Gift Message,Gift Sender Name,Gift Recipient Contact Details,Item Serial Number';

const row = (o: {
  id: string;
  date: string;
  owed: string;
  qty?: number;
  status?: string;
  ship?: string;
  name: string;
}) =>
  [
    'Amazon.com',
    o.id,
    o.date,
    'Not Applicable',
    'USD',
    '0',
    '0',
    '0',
    "'0'",
    o.owed,
    'Not Available',
    'Not Available',
    'B000000000',
    'New',
    String(o.qty ?? 1),
    'Not Available',
    o.status ?? 'Closed',
    'Shipped',
    o.ship ?? 'Not Available',
    'standard',
    'Not Available',
    'Not Available',
    'Not Available',
    `"${o.name}"`,
    'Not Available',
    'Not Available',
    'Not Available',
    'Not Available',
  ].join(',');

export const AMAZON_FILE = [
  HEADER,
  row({
    id: '112-0000001-0000001',
    date: '2026-10-28T15:04:05Z',
    owed: '27.56',
    ship: '2026-10-29T15:00:00Z',
    name: 'Invented desk lamp, warm white',
  }),
  row({
    id: '112-0000001-0000001',
    date: '2026-10-28T15:04:05Z',
    owed: '15.43',
    qty: 2,
    ship: '2026-10-29T15:00:00Z',
    name: 'Invented cable pack',
  }),
  row({
    id: '112-0000002-0000002',
    date: '2026-10-30T15:00:00Z',
    owed: '15.99',
    ship: '2026-10-31T15:00:00Z',
    name: 'Invented phone stand',
  }),
  row({
    id: '112-0000002-0000002',
    date: '2026-10-30T15:00:00Z',
    owed: '9.99',
    status: 'Cancelled',
    name: 'Invented sticker set',
  }),
  row({
    id: '112-0000003-0000003',
    date: '2026-11-01T15:00:00Z',
    owed: '5.40',
    ship: '2026-11-02T15:00:00Z',
    name: 'Invented gel pen, pack of 4',
  }),
  row({
    id: '112-0000003-0000003',
    date: '2026-11-01T15:00:00Z',
    owed: '10.80',
    ship: '2026-11-04T15:00:00Z',
    name: 'Invented note pad',
  }),
].join('\n');

export const OLD_AMAZON_FILE = [
  'Order Date,Order ID,Title,Quantity,Unit Price,Unit Price Tax,Shipping Charge,Total Discounts,Currency',
  '09/15/26,113-0000009-0000009,Invented mug,2,$10.00,$0.80,$0.00,-$1.00,USD',
  '09/15/26,113-0000009-0000009,Invented coaster,1,$5.00,$0.40,,,USD',
].join('\n');
