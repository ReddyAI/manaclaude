-- Money that came back for a purchase: a card offer, a refund or cash back. The bank
-- lists it as an entry of its own, and this ties the two together.
CREATE TABLE money_back (
  id TEXT PRIMARY KEY,
  -- The whole purchase. Empty for cash back taken out of a card, and for an entry that
  -- belongs to no purchase.
  purchase_id TEXT,
  -- The whole entry it came in with. Empty while it is only expected.
  credit_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('offer', 'refund', 'cash_back')),
  status TEXT NOT NULL CHECK (status IN ('expected', 'auto', 'suggested', 'confirmed', 'rejected')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  match_score REAL,
  matched_by TEXT NOT NULL,
  -- What was expected before this money arrived for it. It is expected again once the two
  -- are unlinked.
  expected_amount INTEGER CHECK (expected_amount > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (purchase_id IS NOT NULL OR credit_id IS NOT NULL),
  CHECK ((status = 'expected') = (credit_id IS NULL))
);
-- A pair is stored once, whatever its status, so a rejected one is never proposed again.
CREATE UNIQUE INDEX money_back_pair ON money_back (credit_id, ifnull(purchase_id, ''))
  WHERE credit_id IS NOT NULL;
-- An entry belongs to one purchase.
CREATE UNIQUE INDEX money_back_active_credit ON money_back (credit_id)
  WHERE status IN ('auto', 'confirmed');
CREATE INDEX money_back_purchase ON money_back (purchase_id);

-- Without one of its two entries a link says nothing.
CREATE TRIGGER money_back_transactions_delete
AFTER DELETE ON transactions
BEGIN
  DELETE FROM money_back WHERE credit_id = OLD.id OR purchase_id = OLD.id;
END;
