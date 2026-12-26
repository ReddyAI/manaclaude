/**
 * Opens a page in a tab of its own, so that Passbook stays where you are in
 * this one. The other page isn't told where you came from. Call it right at
 * the press: a browser takes a tab that opens later for a pop-up.
 */
export async function openOutside(url: string): Promise<boolean> {
  globalThis.open?.(url, '_blank', 'noopener,noreferrer');
  return true;
}
