import type { Category, CategoryGroup } from '@manaclaude/shared';

const RANK = { expense: 0, income: 1, transfer: 2 } as const;

/** Spending first, then income and transfers, each under the group it belongs to. */
export function sortCategories(
  categories: readonly Category[],
  groups: readonly CategoryGroup[],
): Category[] {
  const order = new Map(groups.map((g) => [g.id, g.order]));
  const place = (c: Category) => order.get(c.groupId) ?? Number.MAX_SAFE_INTEGER;
  return [...categories].sort(
    (a, b) =>
      RANK[a.kind] - RANK[b.kind] ||
      place(a) - place(b) ||
      a.groupId.localeCompare(b.groupId) ||
      a.order - b.order ||
      a.name.localeCompare(b.name),
  );
}
