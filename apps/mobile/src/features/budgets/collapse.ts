/**
 * Folding budget groups shut (Monarch-style). The folded groups are kept on
 * this device in `settings.collapsedBudgetGroups`.
 */

/** The key a group is saved under. Flex groups get a prefix so they never clash with group ids. */
export function budgetGroupKey(id: string, flexMode: boolean): string {
  return flexMode ? `flex:${id}` : id;
}

/** Folds the group if it is open, opens it if it is folded. */
export function toggleCollapsed(collapsed: readonly string[] | undefined, key: string): string[] {
  const list = collapsed ?? [];
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

/** True when every one of `keys` is folded (and there is at least one). */
export function allCollapsed(collapsed: readonly string[] | undefined, keys: readonly string[]) {
  const set = new Set(collapsed ?? []);
  return keys.length > 0 && keys.every((k) => set.has(k));
}

/**
 * Expand all when every shown group is folded, otherwise fold them all.
 * Keys of groups not shown now (another month or mode) are kept as they are.
 */
export function setAllCollapsed(
  collapsed: readonly string[] | undefined,
  keys: readonly string[],
  fold: boolean,
): string[] {
  const shown = new Set(keys);
  const others = (collapsed ?? []).filter((k) => !shown.has(k));
  return fold ? [...others, ...keys] : others;
}
