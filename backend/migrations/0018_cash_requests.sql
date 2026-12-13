-- Retain the identity after deletion so a delayed retry cannot recreate money.
CREATE TABLE cash_requests (
  scope TEXT NOT NULL CHECK (scope IN ('account', 'entry')),
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  PRIMARY KEY (scope, request_key)
);
