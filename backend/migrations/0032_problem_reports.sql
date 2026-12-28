-- Crash and error reports: the app's (POST /v1/problems) and the Worker's own.
-- They say what broke and where in the code, never what was in it. Kept 90 days.
CREATE TABLE problem_reports (
  -- What the app calls it by: "Problem 12". Not AUTOINCREMENT: the same trouble
  -- once more would use up a number each time.
  number INTEGER PRIMARY KEY,
  -- The app's id for its report, so one sent twice counts once; for the Worker's
  -- own the trouble and the day, so the same one all day long is one row.
  same TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  times INTEGER NOT NULL DEFAULT 1,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  message TEXT,
  page TEXT NOT NULL,
  -- JSON: places, parts, app, os, worker, steps
  report TEXT NOT NULL
);
