import { ORDER_KEY_PREFIX, type OrderKey } from '@manaclaude/shared';
import { noteStatement } from '../changes/record';
import { nowIso, safeEqual, sha256Hex } from '../util/ids';

/**
 * The key the Chrome extension sends orders with. There is one at a time, it
 * can only call POST /v1/orders/import (see the token check in api/app.ts), and
 * only its hash is kept: a stolen browser profile can add orders, never read
 * anything.
 */

interface Row {
  key_hash: string;
  created_at: string;
  last_used_at: string | null;
}

/** What the record of changes calls whoever comes in with it. */
export const EXTENSION = 'Chrome extension';

const hashOf = (token: string) => sha256Hex(new TextEncoder().encode(token));

async function row(db: D1Database): Promise<Row | null> {
  return db
    .prepare('SELECT key_hash, created_at, last_used_at FROM order_import_key WHERE id = 1')
    .first<Row>();
}

export async function getOrderKey(db: D1Database): Promise<OrderKey | null> {
  const saved = await row(db);
  return saved ? { createdAt: saved.created_at, lastUsedAt: saved.last_used_at } : null;
}

/** Makes a new key; an earlier one stops working. The token is shown this once. */
export async function createOrderKey(
  db: D1Database,
  now: Date = new Date(),
): Promise<{ key: OrderKey; token: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = `${ORDER_KEY_PREFIX}${btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')}`;
  const createdAt = nowIso(now);
  await db.batch([
    db
      .prepare(
        `INSERT INTO order_import_key (id, key_hash, created_at, last_used_at) VALUES (1, ?, ?, NULL)
         ON CONFLICT (id) DO UPDATE SET
           key_hash = excluded.key_hash, created_at = excluded.created_at, last_used_at = NULL`,
      )
      .bind(await hashOf(token), createdAt),
    noteStatement(db, { what: 'added', kind: 'key', title: EXTENSION }),
  ]);
  return { key: { createdAt, lastUsedAt: null }, token };
}

export async function deleteOrderKey(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM order_import_key'),
    noteStatement(db, { what: 'deleted', kind: 'key', title: EXTENSION }),
  ]);
}

/** Whether this is the key in use, and notes when it was used. */
export async function isOrderKey(
  db: D1Database,
  token: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!token.startsWith(ORDER_KEY_PREFIX)) return false;
  const saved = await row(db);
  if (!saved || !safeEqual(saved.key_hash, await hashOf(token))) return false;
  await db
    .prepare('UPDATE order_import_key SET last_used_at = ? WHERE id = 1 AND key_hash = ?')
    .bind(nowIso(now), saved.key_hash)
    .run();
  return true;
}
