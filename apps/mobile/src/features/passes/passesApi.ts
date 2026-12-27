import type {
  Pass,
  PassBody,
  PassDeleteResponse,
  PassesResponse,
  PassResponse,
} from '@manaclaude/shared';
import { api, BackendError } from '../../data/backend/client';

/**
 * The Worker's gift card and pass routes. A pass is saved whole under the id
 * the app chose, so sending the same save again changes nothing twice.
 */

/** GET /v1/passes: every pass, archived ones included, and whether a PIN can be kept with one. */
export async function readPasses(): Promise<PassesResponse> {
  try {
    return await api<PassesResponse>('GET', '/v1/passes');
  } catch (e) {
    // A Worker from before passes answers this path with a plain 404.
    if (e instanceof BackendError && e.status === 404)
      throw new BackendError(
        404,
        'passes_missing',
        'Your backend does not keep gift cards and passes yet. Deploy the latest backend to use them.',
      );
    throw e;
  }
}

export const listPasses = async (): Promise<Pass[]> => (await readPasses()).passes;

/** PUT /v1/passes/:id. 409 `pass_balance_negative` when the balance would go below 0. */
export async function putPass(id: string, body: PassBody): Promise<Pass> {
  return (await api<PassResponse>('PUT', `/v1/passes/${encodeURIComponent(id)}`, body)).pass;
}

/** DELETE /v1/passes/:id: the same answer whether or not it was there. */
export async function deletePass(id: string): Promise<void> {
  await api<PassDeleteResponse>('DELETE', `/v1/passes/${encodeURIComponent(id)}`);
}
