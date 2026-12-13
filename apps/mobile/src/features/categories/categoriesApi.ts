import type {
  CategoriesResponse,
  Category,
  CategoryDeleteResponse,
  CategoryGroup,
  CategoryGroupCreateRequest,
  CategoryGroupPatchRequest,
  CategoryGroupResponse,
  CategoryGroupsResponse,
  CategoryMergeResponse,
  CategoryPatchRequest,
  CategoryResponse,
  CreateCategoryRequest,
  ReorderRequest,
  ReorderResponse,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';

/** GET /v1/categories: every category, archived ones included. */
export async function listCategories(): Promise<Category[]> {
  return (await api<CategoriesResponse>('GET', '/v1/categories')).categories;
}

/** POST /v1/categories: a new category in an existing group. */
export async function createCategory(req: CreateCategoryRequest): Promise<Category> {
  return (await api<CategoryResponse>('POST', '/v1/categories', req)).category;
}

/**
 * PATCH /v1/categories/:id: name, archived, excludeFromBudget, order, and
 * since Codex's #74 icon, color, groupId and kind. Any other key is refused.
 */
export async function patchCategory(id: string, patch: CategoryPatchRequest): Promise<Category> {
  return (await api<CategoryResponse>('PATCH', `/v1/categories/${encodeURIComponent(id)}`, patch))
    .category;
}

/** POST /v1/categories/:id/merge: moves everything to `into`, then deletes the category. */
export function mergeCategory(id: string, into: string): Promise<CategoryMergeResponse> {
  return api<CategoryMergeResponse>('POST', `/v1/categories/${encodeURIComponent(id)}/merge`, {
    into,
  });
}

/** DELETE /v1/categories/:id: only a category nothing uses (Codex's #74). */
export async function deleteCategory(id: string): Promise<void> {
  await api<CategoryDeleteResponse>('DELETE', `/v1/categories/${encodeURIComponent(id)}`);
}

// Groups (Codex's #74) ---------------------------------------------------

const groupPath = (id: string) => `/v1/category-groups/${encodeURIComponent(id)}`;

export async function listGroups(): Promise<CategoryGroup[]> {
  return (await api<CategoryGroupsResponse>('GET', '/v1/category-groups')).groups;
}

export async function createGroup(req: CategoryGroupCreateRequest): Promise<CategoryGroup> {
  return (await api<CategoryGroupResponse>('POST', '/v1/category-groups', req)).group;
}

export async function patchGroup(
  id: string,
  patch: CategoryGroupPatchRequest,
): Promise<CategoryGroup> {
  return (await api<CategoryGroupResponse>('PATCH', groupPath(id), patch)).group;
}

/** Only an empty group. */
export async function deleteGroup(id: string): Promise<void> {
  await api<{ deleted: boolean }>('DELETE', groupPath(id));
}

/** Every group, in the new order. */
export async function reorderGroups(ids: string[]): Promise<string[]> {
  const body: ReorderRequest = { ids };
  return (await api<ReorderResponse>('POST', '/v1/category-groups/reorder', body)).ids;
}

/** Every category of one group, archived ones included, in the new order. */
export async function reorderCategories(groupId: string, ids: string[]): Promise<string[]> {
  const body: ReorderRequest = { ids };
  return (await api<ReorderResponse>('POST', `${groupPath(groupId)}/reorder`, body)).ids;
}
