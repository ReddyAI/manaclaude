import { parseDateWithFormat } from '@manaclaude/shared';
import { badRequest } from '../util/errors';

export function validateTransactionDate(date: string, today: string) {
  if (parseDateWithFormat(date, 'YYYY-MM-DD') !== date || date > today)
    throw badRequest('Use a real date no later than today.', 'invalid_body');
}

// Check again in the writing batch so a concurrent tag deletion cannot leave a dangling ID.
export async function tagChecks(db: D1Database, tagIds: string[]) {
  if (tagIds.length === 0) return [];
  const sql = `SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM json_each(?1) j WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id = j.value)
  ) THEN 'valid' ELSE 'missing' END AS state`;
  const id = JSON.stringify(tagIds);
  if ((await db.prepare(sql).bind(id).first('state')) !== 'valid')
    throw badRequest('One or more tags do not exist.', 'invalid_body');
  return [{ sql, id, state: 'valid' }];
}
