-- A confirmed file row points to the kept transaction through its own source identity.
-- Keep the journal if the transaction is deleted or the import is undone.
CREATE TABLE import_metadata_merges (
  import_id TEXT NOT NULL,
  line INTEGER NOT NULL,
  transaction_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  source_identity TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  undo_outcome TEXT CHECK (undo_outcome IN ('restored', 'kept')),
  PRIMARY KEY (import_id, line)
);
CREATE INDEX import_metadata_merges_identity
  ON import_metadata_merges (account_id, source_identity) WHERE undo_outcome IS NULL;
