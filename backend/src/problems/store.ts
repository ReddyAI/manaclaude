import {
  PROBLEM_DAYS,
  type Problem,
  type ProblemKind,
  type ProblemLine,
  type ProblemReport,
  type ProblemsResponse,
} from '@manaclaude/shared';
import { nowIso } from '../util/ids';

/** Crash and error reports in the database: the app's and the Worker's own. */

interface Row {
  number: number;
  at: string;
  last_at: string;
  times: number;
  kind: string;
  name: string;
  message: string | null;
  page: string;
  report: string;
}

type Rest = Pick<Problem, 'places' | 'parts' | 'steps' | 'app' | 'os' | 'worker'>;

export interface NewProblem extends Omit<ProblemReport, 'id' | 'app' | 'os'> {
  /** The same trouble has the same one. */
  same: string;
  app: Rest['app'];
  os: Rest['os'];
  worker: Rest['worker'];
}

/** So many are kept at most: a page that breaks over and over can't fill the database. */
const MOST = 500;
const LISTED = 50;

/**
 * Keeps one and gives its number. The app's again changes nothing; the Worker's again
 * the same day counts up.
 */
export async function saveProblem(db: D1Database, p: NewProblem): Promise<number> {
  const { places, parts, steps, app, os, worker } = p;
  const rest: Rest = { places, parts, steps, app, os, worker };
  const number = await db
    .prepare(
      `INSERT INTO problem_reports (same, at, last_at, times, kind, name, message, page, report)
       VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (same) DO UPDATE SET
         times = times + (excluded.kind = 'worker'),
         last_at = max(last_at, excluded.last_at)
       RETURNING number`,
    )
    .bind(p.same, p.at, p.times, p.kind, p.name, p.message, p.page, JSON.stringify(rest))
    .first<number>('number');
  return number!;
}

const lineOf = (row: Row): ProblemLine => ({
  number: row.number,
  kind: row.kind as ProblemKind,
  at: row.at,
  lastAt: row.last_at,
  times: row.times,
  name: row.name,
  message: row.message,
  page: row.page,
});

export async function listProblems(db: D1Database): Promise<ProblemsResponse> {
  const { results } = await db
    .prepare(
      `SELECT number, at, last_at, times, kind, name, message, page FROM problem_reports
       ORDER BY last_at DESC, number DESC LIMIT ${LISTED}`,
    )
    .all<Row>();
  return { problems: results.map(lineOf) };
}

export async function getProblem(db: D1Database, number: number): Promise<Problem | null> {
  const row = await db
    .prepare('SELECT * FROM problem_reports WHERE number = ?1')
    .bind(number)
    .first<Row>();
  return row && { ...lineOf(row), ...(JSON.parse(row.report) as Rest) };
}

/** Takes away what is older than 90 days, and the oldest of more than there is room for. */
export function clearOldProblems(db: D1Database, now: Date): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM problem_reports WHERE last_at < ?1
         OR number <= (SELECT number FROM problem_reports ORDER BY number DESC LIMIT 1 OFFSET ${MOST})`,
    )
    .bind(nowIso(new Date(now.getTime() - PROBLEM_DAYS * 86_400_000)));
}
