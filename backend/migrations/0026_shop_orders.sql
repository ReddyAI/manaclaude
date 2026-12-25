-- Target next to Amazon. SQLite can't change a CHECK, so the table is made again.
-- An index stays with its table through a rename and goes when the table is dropped.
ALTER TABLE orders RENAME TO orders_amazon_only;
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('amazon', 'target')),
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
INSERT INTO orders
  (id, source, external_order_id, ordered_on, total, currency, items, shipments,
   matched_transaction_id, status, created_at, updated_at)
SELECT id, source, external_order_id, ordered_on, total, currency, items, shipments,
  matched_transaction_id, status, created_at, updated_at
FROM orders_amazon_only;
DROP TABLE orders_amazon_only;
CREATE INDEX orders_status_date ON orders (status, ordered_on DESC, id DESC);
CREATE INDEX orders_date ON orders (ordered_on DESC, id DESC);
CREATE INDEX orders_transaction ON orders (matched_transaction_id);

-- The one key the Chrome extension sends orders with: only its SHA-256 is kept.
CREATE TABLE order_import_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  key_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
