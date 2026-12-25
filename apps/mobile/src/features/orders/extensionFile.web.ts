import type { ExtensionFile } from './extensionFile';

export type { ExtensionFile } from './extensionFile';

export const EXTENSION_FILE = '/passbook-orders.zip';

/** A site without the file answers with its own first page. */
export async function findExtensionFile(): Promise<ExtensionFile> {
  try {
    const res = await fetch(EXTENSION_FILE, { method: 'HEAD' });
    const page = (res.headers.get('content-type') ?? '').includes('text/html');
    return res.ok && !page ? 'here' : 'missing';
  } catch {
    return 'missing';
  }
}

export function downloadExtension(): void {
  const link = document.createElement('a');
  link.href = EXTENSION_FILE;
  link.download = EXTENSION_FILE.slice(1);
  document.body.appendChild(link);
  link.click();
  link.remove();
}
