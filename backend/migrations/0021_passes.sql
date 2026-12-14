-- Gift cards and passes, saved whole under the id the app chose (PUT /v1/passes/:id).
-- entries is a JSON array of { id, date, amount, note }: amount is signed minor
-- units, negative for money spent. No PIN or security code is stored.
CREATE TABLE passes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('gift_card', 'membership', 'loyalty', 'ticket', 'other')),
  name TEXT NOT NULL,
  merchant TEXT,
  currency TEXT,
  starting_balance INTEGER,
  entries TEXT NOT NULL DEFAULT '[]',
  code TEXT,
  code_format TEXT NOT NULL DEFAULT 'none' CHECK (code_format IN ('qr', 'code128', 'none')),
  expires_on TEXT,
  notes TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX passes_updated ON passes (updated_at);
