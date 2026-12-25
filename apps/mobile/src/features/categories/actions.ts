import type {
  Category,
  CategoryGroup,
  CategoryGroupCreateRequest,
  CategoryPatchRequest,
  CreateCategoryRequest,
} from '@manaclaude/shared';
import { createScopedStore } from '../../data/backend/scopedStore';
import { canSaveToBackend, refreshDataset } from '../../data/backend/sync';
import { updateFinance } from '../../data/store';
import { BackendError } from '../../data/backend/client';
import {
  createCategory,
  createGroup,
  deleteCategory,
  deleteGroup,
  listCategories,
  mergeCategory,
  patchCategory,
  patchGroup,
  reorderCategories,
  reorderGroups,
} from './categoriesApi';
import { categoryReorder, compareCategories, moveId } from './categories';

/** The Worker's categories, archived ones included, in memory only. */
export const categoriesStore = createScopedStore(listCategories);

function replace(list: Category[] | null, category: Category): Category[] {
  const rest = (list ?? []).filter((c) => c.id !== category.id);
  return [...rest, category].sort(compareCategories);
}

/**
 * Puts the Worker's copy of a category into the app's data too, so pickers
 * and budgets see a rename or an archive at once. Only when the data on
 * screen is this backend's: sample data is never changed.
 */
function intoDataset(category: Category): void {
  if (!canSaveToBackend()) return;
  updateFinance((d) => ({
    ...d,
    categories: d.categories.some((c) => c.id === category.id)
      ? d.categories.map((c) => (c.id === category.id ? category : c))
      : [...d.categories, category],
  }));
}

export async function addCategory(req: CreateCategoryRequest): Promise<Category> {
  const category = await categoriesStore.mutate(
    () => createCategory(req),
    (list, c) => replace(list, c),
  );
  intoDataset(category);
  return category;
}

export async function changeCategory(id: string, patch: CategoryPatchRequest): Promise<Category> {
  const category = await categoriesStore.mutate(
    () => patchCategory(id, patch),
    (list, c) => replace(list, c),
  );
  intoDataset(category);
  return category;
}

/** A 409 from a reorder: the list changed meanwhile. */
function reorderText(e: unknown): unknown {
  if (e instanceof BackendError && e.status === 409)
    return new BackendError(
      409,
      e.code,
      'The list changed on your backend meanwhile, so nothing moved. It has been loaded again; try once more.',
    );
  return e;
}

/**
 * Moves a category one place up or down in its group with one reorder call
 * (Codex's #74) that names every category of the group. Then the categories
 * and the data are loaded again. On a refusal the list is loaded again so
 * the screen shows what the Worker has, and the error is passed on.
 */
export async function moveCategory(
  all: readonly Category[],
  groupId: string,
  id: string,
  direction: -1 | 1,
): Promise<void> {
  try {
    await reorderCategories(groupId, categoryReorder(all, groupId, id, direction));
  } catch (e) {
    void categoriesStore.load();
    throw reorderText(e);
  }
  await categoriesStore.load();
  void refreshDataset();
}

/** DELETE /v1/categories/:id: only an unused category; others are archived or merged. */
export async function removeCategory(id: string): Promise<void> {
  await categoriesStore.mutate(
    () => deleteCategory(id),
    (list) => (list ?? []).filter((c) => c.id !== id),
  );
  if (canSaveToBackend())
    updateFinance((d) => ({ ...d, categories: d.categories.filter((c) => c.id !== id) }));
}

// Groups live in the dataset: after a change it is loaded again.

export async function addGroup(req: CategoryGroupCreateRequest): Promise<void> {
  await createGroup(req);
  await refreshDataset();
}

export async function renameGroup(id: string, name: string): Promise<void> {
  await patchGroup(id, { name });
  await refreshDataset();
}

export async function removeGroup(id: string): Promise<void> {
  await deleteGroup(id);
  await refreshDataset();
}

/** Moves a group one place among all groups. */
export async function moveGroup(
  groups: readonly CategoryGroup[],
  id: string,
  direction: -1 | 1,
): Promise<void> {
  const ids = [...groups]
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map((g) => g.id);
  try {
    await reorderGroups(moveId(ids, id, direction));
  } catch (e) {
    void refreshDataset();
    throw reorderText(e);
  }
  await refreshDataset();
}

/**
 * Merges one category into another on the Worker, then loads the categories
 * and the data again: transactions, budgets, rules and bills all changed.
 */
export async function mergeInto(id: string, into: string) {
  const result = await categoriesStore.mutate(
    () => mergeCategory(id, into),
    (list) => (list ?? []).filter((c) => c.id !== id),
  );
  void refreshDataset();
  return result;
}
