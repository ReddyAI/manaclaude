import { parseDateWithFormat, type Goal } from '@manaclaude/shared';
import { insertStatement, selectOne } from '../db/table';
import { goalsTable } from '../db/tables';
import { badRequest } from '../util/errors';

/** Makes a goal, or replaces the one with this id. The last save wins. */
export async function saveGoal(
  db: D1Database,
  wanted: Goal,
): Promise<{ goal: Goal; created: boolean }> {
  if (wanted.targetDate !== null && !parseDateWithFormat(wanted.targetDate, 'YYYY-MM-DD'))
    throw badRequest('targetDate: use a real date as YYYY-MM-DD.', 'invalid_body');
  const accountIds = [...new Set(wanted.accountIds)];
  if (accountIds.length > 0) {
    const found = await db
      .prepare('SELECT count(*) AS n FROM accounts WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(accountIds))
      .first<{ n: number }>();
    if ((found?.n ?? 0) !== accountIds.length)
      throw badRequest('accountIds: one of these accounts does not exist.', 'invalid_body');
  }
  const goal: Goal = { ...wanted, accountIds };
  const before = await selectOne(db, goalsTable, 'id = ?', [goal.id]);
  await insertStatement(db, goalsTable, goal, 'upsert').run();
  return { goal, created: !before };
}
