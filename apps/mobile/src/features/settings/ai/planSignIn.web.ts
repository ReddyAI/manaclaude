import { startPlan } from './aiApi';

/**
 * Web build: OpenAI's page opens in a new tab and ends on an address of this
 * computer where nothing answers. You paste that address.
 */
export async function signInToPlan(): Promise<'linked' | 'paste'> {
  const { url } = await startPlan();
  globalThis.open?.(url, '_blank', 'noopener');
  return 'paste';
}
