import { scanFromURLAsync } from 'expo-camera';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { expectBack } from '../lock/trip';
import { letGo, readyReader } from './codeReader';
import { fromScan, SCAN_TYPES, type ScannedCode } from './scanCode';

/** Reading a card's code off a screenshot. The picture stays on the device and isn't kept. */

/** Lets the person pick one picture. Null when they didn't. */
export async function pickCodePicture(): Promise<string | null> {
  expectBack();
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    // As it is: a picture made smaller loses thin bars.
    quality: 1,
    allowsEditing: false,
  });
  return (picked.canceled ? undefined : picked.assets[0]?.uri) ?? null;
}

function forget(uri: string): void {
  try {
    if (Platform.OS === 'web') letGo(uri);
    else new File(uri).delete();
  } catch {
    // The system clears the picker's cache by itself in time.
  }
}

/** Every code in the picture, each once. The copy the picker made is deleted afterwards. */
export async function readCodePicture(uri: string): Promise<ScannedCode[]> {
  try {
    await readyReader();
    // Without the kinds it would look for QR codes only.
    const found = await scanFromURLAsync(uri, [...SCAN_TYPES]);
    const codes = new Map<string, ScannedCode>();
    for (const { type, data } of found) {
      const code = fromScan(type, data ?? '');
      if (code) codes.set(`${code.shape}|${code.code}`, code);
    }
    return [...codes.values()];
  } finally {
    forget(uri);
  }
}
