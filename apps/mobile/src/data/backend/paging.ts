/**
 * Lists the Worker pages with `nextCursor` (Codex's #73: stored files,
 * imports, alerts). The first page is asked for with no cursor; "Show older"
 * asks for the next with the cursor the last page gave. Filters such as
 * `dismissed=1` stay on every page.
 */
export function pagePath(
  path: string,
  cursor: string | null | undefined,
  query: Record<string, string> = {},
): string {
  const params = new URLSearchParams(query);
  if (cursor) params.set('cursor', cursor);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/** A page's cursor, or null when it was the last (an older Worker sends none). */
export function nextCursorOf(r: { nextCursor?: string | null }): string | null {
  return typeof r.nextCursor === 'string' && r.nextCursor !== '' ? r.nextCursor : null;
}

/** Joins an older page onto what is shown, without showing anything twice. */
export function appendPage<T extends { id: string }>(
  shown: readonly T[],
  older: readonly T[],
): T[] {
  const seen = new Set(shown.map((x) => x.id));
  return [...shown, ...older.filter((x) => !seen.has(x.id))];
}
