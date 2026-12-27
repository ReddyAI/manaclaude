import { requireOptionalNativeModule } from 'expo';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

/** `modules/lock`, in the Android app only. */
export interface LockPhone {
  /** How long the app was out of sight before it came back last, once: 0 when it was only covered. */
  awayFor(): number;
  /** Milliseconds since the phone was started. Changing its clock doesn't change this. */
  upFor(): number;
  /** Absences of `limit` ms and more come back covered in `color`; below 0 there is no lock. */
  guard(limit: number, color: string): Promise<void>;
  uncover(): Promise<void>;
  newSalt(): string;
  /** What is kept in place of the PIN. */
  scramble(pin: string, salt: string): Promise<string>;
  /** While on, no window of the app can be photographed or recorded, or is seen among the recent apps. */
  hideFromPictures(on: boolean): Promise<void>;
  /** Empties the clipboard after `ms`, also when the app is out of sight by then. */
  clearClipboard(ms: number): Promise<void>;
}

/** null where the app can't be locked: on the web, and on an iPhone for now. */
export const lockPhone = (): LockPhone | null =>
  requireOptionalNativeModule<LockPhone>('PassbookLock');

const KEY = 'passbook.lock';

/** The phone's own secure storage, the one the backend's token is in. */
export async function readKept(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(KEY);
  } catch {
    // It holds the backend's token too, so without it there is nothing to lock.
    return null;
  }
}

export async function writeKept(value: string | null): Promise<void> {
  if (value === null) await SecureStore.deleteItemAsync(KEY);
  else await SecureStore.setItemAsync(KEY, value);
}

/** Whether a finger is set up on the phone. */
export async function hasFinger(): Promise<boolean> {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    return level === LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG;
  } catch {
    return false;
  }
}

/** 'pin': closed, or "Use PIN". 'tired': too many wrong fingers, the phone takes none for a while. */
export type FingerAnswer = 'yes' | 'pin' | 'tired' | 'missing';

/** How long Android's window takes to be gone, in ms. */
const CLOSING = 300;
let open = false;

/** Android's own window that asks for the finger. */
export async function askFinger(title: string): Promise<FingerAnswer> {
  if (open) {
    // One that came up just as the app was left never answers, and no other opens before it's gone.
    await LocalAuthentication.cancelAuthenticate();
    await new Promise((resolve) => setTimeout(resolve, CLOSING));
  }
  open = true;
  try {
    const answer = await LocalAuthentication.authenticateAsync({
      promptMessage: title,
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
      biometricsSecurityLevel: 'strong',
      requireConfirmation: false,
    });
    if (answer.success) return 'yes';
    if (answer.error === 'lockout') return 'tired';
    return answer.error === 'not_enrolled' || answer.error === 'not_available' ? 'missing' : 'pin';
  } catch {
    return 'missing';
  } finally {
    open = false;
  }
}
