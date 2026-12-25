import type { MadeFile } from './saveFile';

export type { MadeFile } from './saveFile';

export const SAVE_LABEL = 'Download';

/** The browser's version of saveFile: a download under the file's own name. */
export async function saveFile(file: MadeFile): Promise<void> {
  const type = typeof file.content === 'string' ? `${file.type};charset=utf-8` : file.type;
  const url = URL.createObjectURL(new Blob([file.content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // The browser has taken the file by now; let go of the copy in memory.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The download is already kept. */
export const keepFile = null;
