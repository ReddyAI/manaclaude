import { stillExpected, type Id } from '@manaclaude/shared';
import { bulkInsertSpecs, toStatement } from '../db/bulk';
import { selectAll } from '../db/table';
import { moneyBackTable } from '../db/tables';

/**
 * Ends what these entries were tied to, for one that is a transfer or no money
 * in at all now: it no longer counts as money back anywhere. What you had said
 * would come for the purchase is expected again. Goes in the batch that makes
 * the change.
 */
export async function endMoneyBack(
  db: D1Database,
  creditIds: readonly Id[],
  now: string,
): Promise<D1PreparedStatement[]> {
  const ids = JSON.stringify(creditIds);
  const rows = await selectAll(
    db,
    moneyBackTable,
    "status IN ('auto', 'confirmed') AND credit_id IN (SELECT value FROM json_each(?))",
    [ids],
  );
  return [
    db
      .prepare(
        "DELETE FROM money_back WHERE status <> 'rejected' AND credit_id IN (SELECT value FROM json_each(?))",
      )
      .bind(ids),
    ...bulkInsertSpecs(
      moneyBackTable,
      rows.flatMap((m) => stillExpected(m, now)),
      'upsert',
    ).map((spec) => toStatement(db, spec)),
  ];
}
