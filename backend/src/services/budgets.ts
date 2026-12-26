import type { BudgetFlexType, CategoryBudget, CurrencyCode, Id } from '@manaclaude/shared';
import { bulkInsertSpecs, runSpecs } from '../db/bulk';
import { selectAll } from '../db/table';
import { budgetsTable } from '../db/tables';

export interface BudgetSave {
  categoryId: Id;
  month: string;
  amount: number;
  currency: CurrencyCode;
  rollover: boolean;
  flexType: BudgetFlexType | null;
  /** Months after this one that have a budget already get the same. */
  applyToLaterMonths?: boolean;
}

/** Sets a category's budget for a month. Answers with its budgets from that month on. */
export async function saveBudget(db: D1Database, b: BudgetSave): Promise<CategoryBudget[]> {
  const { categoryId, month, applyToLaterMonths, ...fields } = b;
  const rows: CategoryBudget[] = [
    { id: `bud_${month}_${categoryId}`, categoryId, month, ...fields },
  ];
  if (applyToLaterMonths) {
    const later = await selectAll(db, budgetsTable, 'category_id = ? AND month > ?', [
      categoryId,
      month,
    ]);
    for (const l of later) rows.push({ ...l, ...fields });
  }
  // Upsert on (category, month): the unique index decides, whatever the row id.
  await runSpecs(db, [
    ...bulkInsertSpecs(budgetsTable, rows, 'ignore'),
    {
      sql: `UPDATE budgets SET amount = json_extract(j.value, '$[2]'), currency = json_extract(j.value, '$[3]'),
              rollover = json_extract(j.value, '$[4]'), flex_type = json_extract(j.value, '$[5]')
            FROM json_each(?) AS j
            WHERE budgets.category_id = json_extract(j.value, '$[0]') AND budgets.month = json_extract(j.value, '$[1]')`,
      params: [
        JSON.stringify(
          rows.map((r) => [
            r.categoryId,
            r.month,
            r.amount,
            r.currency,
            r.rollover ? 1 : 0,
            r.flexType,
          ]),
        ),
      ],
      rows: rows.length,
    },
  ]);
  return selectAll(db, budgetsTable, 'category_id = ? AND month >= ?', [categoryId, month]);
}
