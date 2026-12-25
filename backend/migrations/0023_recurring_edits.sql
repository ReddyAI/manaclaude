-- Bills you change by hand. `edits` says which fields you set and when, so the
-- nightly run leaves them alone; `matches` holds the other names a bill's
-- charges go by. Both are JSON lists.
ALTER TABLE recurring_items ADD COLUMN edits TEXT NOT NULL DEFAULT '[]';
ALTER TABLE recurring_items ADD COLUMN matches TEXT NOT NULL DEFAULT '[]';
-- A bill's own charges, for its page and for the nightly run.
CREATE INDEX transactions_recurring ON transactions(recurring_id, date) WHERE recurring_id IS NOT NULL;
