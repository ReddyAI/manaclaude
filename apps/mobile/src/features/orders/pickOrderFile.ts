import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { expectBack } from '../lock/trip';

/** Largest order file read on the phone. Years of Amazon orders fit well under this. */
export const ORDER_FILE_MAX_BYTES = 30 * 1024 * 1024;

/**
 * Opens the file picker for Amazon's order history CSV and reads it as text
 * on the device. null when cancelled; `{ error }` when the file can't be used.
 */
export async function pickOrderFile(): Promise<{ text: string } | { error: string } | null> {
  expectBack();
  const res = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled) return null;
  const asset = res.assets[0];
  if (!asset) return null;
  if (asset.size !== undefined && asset.size > ORDER_FILE_MAX_BYTES)
    return { error: 'This file is larger than 30 MB. Choose Retail.OrderHistory.1.csv itself.' };
  try {
    // On the web the picker hands over the browser's own file.
    const text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
    return { text };
  } catch {
    return { error: 'The file could not be read on this device.' };
  }
}
