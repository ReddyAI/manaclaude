import type { Tag } from '@manaclaude/shared';
import { insertStatement, selectOne } from '../db/table';
import { tagsTable } from '../db/tables';
import { conflict } from '../util/errors';

/**
 * Makes a tag, or renames the one with this id. Names are unique whatever
 * their case, because imports find tags by name.
 */
export async function saveTag(db: D1Database, tag: Tag): Promise<{ tag: Tag; created: boolean }> {
  const clash = await db
    .prepare('SELECT id FROM tags WHERE lower(name) = lower(?) AND id <> ?')
    .bind(tag.name, tag.id)
    .first<{ id: string }>();
  if (clash) throw conflict('A tag with this name already exists.', 'tag_exists');
  const before = await selectOne(db, tagsTable, 'id = ?', [tag.id]);
  await insertStatement(db, tagsTable, tag, 'upsert').run();
  return { tag, created: !before };
}
