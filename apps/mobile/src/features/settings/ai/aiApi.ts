import {
  AI_PROVIDERS,
  THINKING_WAIT_MS,
  USUAL_THINKING,
  type AiKeyRequest,
  type AiModelsResponse,
  type AiProvider,
  type AiStatusResponse,
  type AiTryRequest,
  type AiTryResponse,
} from '@manaclaude/shared';
import { api } from '../../../data/backend/client';
import { createScopedStore, type ScopedStore } from '../../../data/backend/scopedStore';
import { aiStatusStore } from '../../ask/aiStatus';

const keyPath = (provider: AiProvider) => `/v1/ai/keys/${provider}`;

/** What each service offers its key, in memory only. */
export const aiModelStores = Object.fromEntries(
  AI_PROVIDERS.map((p) => [
    p,
    createScopedStore(() => api<AiModelsResponse>('GET', `/v1/ai/models?provider=${p}`)),
  ]),
) as Record<AiProvider, ScopedStore<AiModelsResponse>>;

/** Tried on its service by the backend, then kept there. Throws what was wrong with it. */
export async function saveAiKey(provider: AiProvider, body: AiKeyRequest): Promise<void> {
  await aiStatusStore.mutate(
    () => api<AiStatusResponse>('PUT', keyPath(provider), body),
    (_, status) => status,
  );
  void aiModelStores[provider].load();
}

export async function removeAiKey(provider: AiProvider): Promise<void> {
  await aiStatusStore.mutate(
    () => api<AiStatusResponse>('DELETE', keyPath(provider)),
    (_, status) => status,
  );
}

export const tryAi = (body: AiTryRequest): Promise<AiTryResponse> =>
  api('POST', '/v1/ai/try', body, {
    timeoutMs: THINKING_WAIT_MS[body.thinking ?? USUAL_THINKING],
  });
