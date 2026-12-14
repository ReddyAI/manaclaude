-- Shop orders (v1: Amazon's order-history export, read on the phone and sent
-- in by POST /v1/orders/import). One row per order; a repeat import updates it.
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('amazon')),
  external_order_id TEXT NOT NULL,
  ordered_on TEXT NOT NULL,
  total INTEGER NOT NULL,
  currency TEXT NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',
  shipments TEXT NOT NULL DEFAULT '[]',
  matched_transaction_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('matched', 'ambiguous', 'unmatched', 'dismissed', 'applied')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source, external_order_id)
);
CREATE INDEX orders_status_date ON orders (status, ordered_on DESC, id DESC);
CREATE INDEX orders_date ON orders (ordered_on DESC, id DESC);
CREATE INDEX orders_transaction ON orders (matched_transaction_id);
