ALTER TABLE connections ADD COLUMN account_review TEXT;
ALTER TABLE connections ADD COLUMN account_review_result TEXT;
ALTER TABLE link_sessions ADD COLUMN review_accounts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN bank_sync_from TEXT;

-- An old login can keep syncing its other accounts without recreating the moved one.
CREATE TABLE retired_bank_accounts (
  connection_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  PRIMARY KEY (connection_id, external_id)
);

-- The same bank transaction reference can be issued by two unrelated logins.
DROP INDEX transactions_provider_id;
CREATE UNIQUE INDEX transactions_provider_id ON transactions (
  account_id, source,
  CASE WHEN source = 'connector' THEN coalesce(connection_id, '') ELSE '' END,
  external_id
) WHERE external_id IS NOT NULL;

-- Preserve historical review decisions and their public IDs during a provider switch.
ALTER TABLE history_bank_reviews RENAME TO history_bank_reviews_legacy;
CREATE TABLE history_bank_reviews (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  previous TEXT,
  signature TEXT NOT NULL,
  candidate_ids TEXT NOT NULL,
  decision_token TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'kept', 'skipped', 'obsolete')),
  updated_at TEXT NOT NULL,
  connection_id TEXT GENERATED ALWAYS AS (coalesce(json_extract(payload, '$.connectionId'), '')) VIRTUAL,
  UNIQUE(account_id, connection_id, external_id)
);
INSERT INTO history_bank_reviews
  (id, account_id, external_id, payload, previous, signature, candidate_ids, decision_token, status, updated_at)
SELECT id, account_id, external_id, payload, previous, signature, candidate_ids, decision_token, status, updated_at
FROM history_bank_reviews_legacy;
DROP TABLE history_bank_reviews_legacy;

CREATE TRIGGER history_revision_history_bank_reviews_insert AFTER INSERT ON history_bank_reviews
BEGIN
  UPDATE history_revision SET revision = lower(hex(randomblob(32))) WHERE id = 1;
END;
CREATE TRIGGER history_revision_history_bank_reviews_update AFTER UPDATE ON history_bank_reviews
BEGIN
  UPDATE history_revision SET revision = lower(hex(randomblob(32))) WHERE id = 1;
END;
CREATE TRIGGER history_revision_history_bank_reviews_delete AFTER DELETE ON history_bank_reviews
BEGIN
  UPDATE history_revision SET revision = lower(hex(randomblob(32))) WHERE id = 1;
END;

CREATE TRIGGER history_revision_account_review AFTER UPDATE OF account_review, account_review_result ON connections
WHEN OLD.account_review IS NOT NEW.account_review OR OLD.account_review_result IS NOT NEW.account_review_result
BEGIN
  UPDATE history_revision SET revision = lower(hex(randomblob(32))) WHERE id = 1;
END;
