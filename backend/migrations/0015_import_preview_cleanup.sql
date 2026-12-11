-- Existing open previews get a full review window from rollout.
ALTER TABLE imports ADD COLUMN preview_expires_at TEXT;
UPDATE imports SET preview_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','+30 days')
WHERE committed_at IS NULL AND status IN ('preview','needs_mapping','committing');
CREATE INDEX imports_preview_expiry ON imports(preview_expires_at)
WHERE preview_expires_at IS NOT NULL;
CREATE INDEX imports_discarded ON imports(id) WHERE status = 'discarded' AND committed_at IS NULL;
CREATE INDEX transactions_import_id ON transactions(import_id) WHERE import_id IS NOT NULL;
CREATE INDEX imports_file_key ON imports(r2_key);

-- Retire the D1 reference and record the outstanding R2 operation atomically.
CREATE TABLE import_file_deletions (
  import_id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL
);
CREATE TRIGGER queue_deleted_import_file AFTER DELETE ON imports BEGIN
  INSERT INTO import_file_deletions(import_id, r2_key) VALUES (OLD.id, OLD.r2_key);
END;
