import {
  isPersonTag,
  PERSON_TAG_PREFIX,
  type Id,
  type Tag,
  type TagDeleteResponse,
  type TagMergeResponse,
  type TagSaveRequest,
  type TagSaveResponse,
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

/**
 * A new id for a tag made on this phone: "tag_" and 20 random letters and
 * digits. Someone you share costs with is a tag whose id says so.
 */
export function newTagId(random: () => number = Math.random, person = false): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = person ? PERSON_TAG_PREFIX : 'tag_';
  for (let i = 0; i < 20; i += 1) id += letters[Math.floor(random() * letters.length)];
  return id;
}

export const TAG_NAME_MAX = 40;

/** Why a name can't be used, when a person has it and a tag is wanted, or the other way round. */
export function nameTaken(existing: Tag, person: boolean): string | null {
  if (isPersonTag(existing.id) === person) return null;
  return person
    ? `"${existing.name}" is already the name of a tag. Add a last name or an initial.`
    : `"${existing.name}" is someone you share costs with. Give the tag another name.`;
}

/** The tag already named this, whatever the case, or undefined. */
export function sameName(tags: readonly Tag[], name: string): Tag | undefined {
  const wanted = name.trim().toLowerCase();
  return tags.find((t) => t.name.trim().toLowerCase() === wanted);
}
