import { Directory, File, Paths } from 'expo-file-system';
import { ResultCode, startActivityAsync } from 'expo-intent-launcher';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { expectBack } from '../lock/trip';

/**
 * Handing a file the app made to the person. On a phone it is written to the
 * app's private cache and the share sheet opens, where it can go to Drive,
 * email or another app. The browser's version downloads it.
 */

export interface MadeFile {
  name: string;
  /** "text/csv", "application/zip". */
  type: string;
  content: string | Uint8Array<ArrayBuffer>;
}

export const SAVE_LABEL = 'Share';

export async function saveFile(file: MadeFile): Promise<void> {
  const dir = new Directory(Paths.cache, 'exports');
  // Only the latest one stays, and only until the phone clears the cache.
  if (dir.exists) dir.delete();
  dir.create({ intermediates: true, idempotent: true });
  const target = new File(dir, file.name);
  target.create();
  target.write(file.content);
  expectBack();
  await Sharing.shareAsync(target.uri, { mimeType: file.type, dialogTitle: file.name });
}

async function saveAs(file: MadeFile): Promise<boolean> {
  expectBack();
  const { resultCode, data } = await startActivityAsync('android.intent.action.CREATE_DOCUMENT', {
    category: 'android.intent.category.OPENABLE',
    type: file.type,
    extra: { 'android.intent.extra.TITLE': file.name },
  });
  if (resultCode !== ResultCode.Success || !data) return false;
  new File(data).write(file.content);
  return true;
}

/**
 * Android's own "Save as", where the person picks the folder: its share sheet
 * has no such choice. null where sharing or a download already offers it.
 * Answers false when they closed it.
 */
export const keepFile = Platform.OS === 'android' ? saveAs : null;
