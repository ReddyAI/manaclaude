-- A short lease prevents duplicate AI calls without changing the visible receipt status.
ALTER TABLE receipts ADD COLUMN scan_started_at TEXT;
