import { beforeEach, expect, it } from 'vitest';
import { db, freshDb } from './helpers';
import { client } from './worker';

beforeEach(freshDb);
const { api } = client();
type Row = { id: string };
type Page = { nextCursor: string | null; alerts: Row[]; imports: Row[]; files: Row[] };
const get = async (path: string) => (await api<Page>('GET', '/v1/' + path)).body;
const stamp = '2026-10-12T10:00:00.000Z';
const ids = (n: number) =>
  Array.from({ length: n }, (_, i) => 'row_' + String(n - i).padStart(3, '0'));

it('reaches older stored files past 200 and continues after the boundary is deleted or a newer row arrives', async () => {
  const names = ids(203);
  await db
    .prepare(
      `INSERT INTO imports (id,format,status,file_name,content_type,size,sha256,r2_key,preview,created_at,updated_at)
    SELECT value,'csv','preview','file.csv','text/csv',10,'hash',value,'{}',?1,?1 FROM json_each(?2)`,
    )
    .bind(stamp, JSON.stringify(names))
    .run();
  const first = await get('vault');
  expect(first.files.map((f) => f.id)).toEqual(names.slice(0, 200));
  expect(first.files[0]).not.toHaveProperty('preview');
  expect(first.nextCursor).toBeTruthy();
  expect((await get('imports?limit=2')).imports.map((f) => f.id)).toEqual(names.slice(0, 2));
  await db.prepare('DELETE FROM imports WHERE id=?').bind(first.files.at(-1)!.id).run();
  await db
    .prepare(
      `INSERT INTO imports (id,format,status,file_name,content_type,size,sha256,r2_key,created_at,updated_at)
    VALUES ('new','csv','preview','new.csv','text/csv',10,'hash','new','2026-11-01','2026-11-01')`,
    )
    .run();
  const second = await get('imports?limit=2&cursor=' + first.nextCursor);
  const last = await get('vault?limit=2&cursor=' + second.nextCursor);
  expect([...first.files, ...second.imports, ...last.files].map((r) => r.id)).toEqual(names);
  expect(last.nextCursor).toBeNull();
});

it('uses separate stable creation and dismissal order and rejects cursors from another filter', async () => {
  const names = ids(102);
  await db
    .prepare(
      "INSERT INTO alerts(id,type,message,created_at) SELECT value,'unusual','Example',? FROM json_each(?)",
    )
    .bind(stamp, JSON.stringify(names))
    .run();
  const first = await get('alerts');
  expect(first.alerts).toHaveLength(100);
  const last = await get('alerts?cursor=' + first.nextCursor);
  expect([...first.alerts, ...last.alerts].map((row) => row.id)).toEqual(names);
  expect(last.nextCursor).toBeNull();
  await db
    .prepare(
      "UPDATE alerts SET dismissed_at=CASE id WHEN 'row_001' THEN '2026-11-02' ELSE '2026-11-01' END",
    )
    .run();
  expect((await get('alerts')).alerts).toEqual([]);
  const dismissed = await get('alerts?dismissed=1&limit=2');
  expect(dismissed.alerts.map((r) => r.id)).toEqual(['row_001', 'row_102']);
  const next = await get('alerts?dismissed=1&limit=2&cursor=' + dismissed.nextCursor);
  expect(next.alerts.map((r) => r.id)).toEqual(['row_101', 'row_100']);
  for (const path of [
    'alerts?dismissed=1&cursor=' + first.nextCursor,
    'alerts?cursor=' + dismissed.nextCursor,
    'vault?cursor=' + first.nextCursor,
  ])
    expect(await api('GET', '/v1/' + path)).toMatchObject({
      status: 400,
      body: { error: 'invalid_cursor' },
    });
});

it('rejects malformed cursors and invalid limits', async () => {
  for (const path of [
    'alerts?limit=101',
    'imports?limit=201',
    'vault?limit=-1',
    'vault?limit=2.5',
    'vault?limit=0',
    'imports?cursor=bad',
    'alerts?cursor=',
  ])
    expect((await api('GET', '/v1/' + path)).status).toBe(400);
});
