-- Two-step sign-in with an authenticator app (services/two-step.ts).
-- The one row is there only while it is on. The authenticator's key itself is in
-- connection_credentials under "two_step", encrypted like a bank login.
CREATE TABLE two_step (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  turned_on_at TEXT NOT NULL,
  -- The newest 30-second step whose code was used: neither it nor an older one works again.
  last_step INTEGER NOT NULL,
  -- Codes tried since the last right one, and until when no code is looked at.
  tries INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

-- Backup codes, each good once. Only their hashes.
CREATE TABLE two_step_codes (
  code_hash TEXT PRIMARY KEY,
  used_at TEXT
);

-- Phones and browsers that connected with a code. Only the hash of each one's token.
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
