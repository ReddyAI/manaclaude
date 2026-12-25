/**
 * The website hands out the Chrome extension as a ZIP file (made by
 * extensions/orders and put into the site by its build). An app on a phone has
 * no use for it.
 */
export const EXTENSION_FILE = '/passbook-orders.zip';

export type ExtensionFile =
  /** Not a browser. */
  | 'elsewhere'
  | 'here'
  /** A copy of the site that was made without it. */
  | 'missing';

export async function findExtensionFile(): Promise<ExtensionFile> {
  return 'elsewhere';
}

export function downloadExtension(): void {}
