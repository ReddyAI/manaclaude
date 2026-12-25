import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/**
 * Handing a file the app made to the person. On a phone it is written to the
 * app's private cache and the share sheet opens, where it can go to Files,
 * Drive, email or another app. The browser's version downloads it.
 */

export interface MadeFile {
  name: string;
  /** "text/csv", "application/json". */
  type: string;
  text: string;
}

export const SAVE_LABEL = 'Share';

export async function saveFile(file: MadeFile): Promise<void> {
  const dir = new Directory(Paths.cache, 'exports');
  // Only the latest one stays, and only until the phone clears the cache.
  if (dir.exists) dir.delete();
  dir.create({ intermediates: true, idempotent: true });
  const target = new File(dir, file.name);
  target.create();
  target.write(file.text);
  await Sharing.shareAsync(target.uri, { mimeType: file.type, dialogTitle: file.name });
}
