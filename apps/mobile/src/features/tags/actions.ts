import type {
  Id,
  Tag,
  TagDeleteResponse,
  TagMergeResponse,
  TagSaveRequest,
  TagSaveResponse,
} from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { updateFinance } from '../../data/store';

/** Tags: PUT /v1/tags/:id, DELETE /v1/tags/:id and POST /v1/tags/:id/merge. */

export function putTag(id: Id, body: TagSaveRequest): Promise<TagSaveResponse> {
  return api<TagSaveResponse>('PUT', `/v1/tags/${encodeURIComponent(id)}`, body);
}

export function deleteTag(id: Id): Promise<TagDeleteResponse> {
  return api<TagDeleteResponse>('DELETE', `/v1/tags/${encodeURIComponent(id)}`);
}

export function mergeTag(id: Id, into: Id): Promise<TagMergeResponse> {
  return api<TagMergeResponse>('POST', `/v1/tags/${encodeURIComponent(id)}/merge`, { into });
}

export function putTagInData(tag: Tag): void {
  updateFinance((d) => ({
    ...d,
    tags: d.tags.some((t) => t.id === tag.id)
      ? d.tags.map((t) => (t.id === tag.id ? tag : t))
      : [...d.tags, tag],
  }));
}

/** A new id for a tag made on this phone: "tag_" and 20 random letters and digits. */
export function newTagId(random: () => number = Math.random): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'tag_';
  for (let i = 0; i < 20; i += 1) id += letters[Math.floor(random() * letters.length)];
  return id;
}

export const TAG_NAME_MAX = 40;

/** The tag already named this, whatever the case, or undefined. */
export function sameName(tags: readonly Tag[], name: string): Tag | undefined {
  const wanted = name.trim().toLowerCase();
  return tags.find((t) => t.name.trim().toLowerCase() === wanted);
}
