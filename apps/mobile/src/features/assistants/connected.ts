import type { McpClientsResponse, McpClientSummary } from '@manaclaude/shared';
import { api } from '../../data/backend/client';
import { createScopedStore } from '../../data/backend/scopedStore';

/** GET /v1/mcp/clients: the assistants your backend knows, in memory only. */
export const assistantsStore = createScopedStore(
  async (): Promise<McpClientSummary[]> =>
    (await api<McpClientsResponse>('GET', '/v1/mcp/clients')).clients,
);

/** DELETE /v1/mcp/clients/:id: removes it and revokes its grants. */
export async function removeAssistant(id: string): Promise<void> {
  await api<{ deleted: boolean }>('DELETE', `/v1/mcp/clients/${encodeURIComponent(id)}`);
}

const CLAUDE_HOST = /(^|\.)(claude\.(ai|com)|anthropic\.com)$/i;

/**
 * Claude itself, where it was allowed in: the last time, when it was more than
 * once. Whether the connector is still there inside Claude, nobody here can
 * tell.
 */
export function claudeIn(list: readonly McpClientSummary[]): McpClientSummary | null {
  return (
    list
      .filter(
        (a) =>
          a.connected && (a.redirectHosts.some((h) => CLAUDE_HOST.test(h)) || a.name === 'Claude'),
      )
      .sort((a, b) => (b.connectedAt ?? '').localeCompare(a.connectedAt ?? ''))[0] ?? null
  );
}
