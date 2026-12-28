-- When a verified backup was made and which run on GitHub holds it. The backup itself is
-- only there, encrypted (backend/recovery/). Status shows the newest one, and an alert
-- comes after ten days without one (services/backups.ts).
CREATE TABLE backups (
  made_at TEXT PRIMARY KEY,
  run TEXT
);
