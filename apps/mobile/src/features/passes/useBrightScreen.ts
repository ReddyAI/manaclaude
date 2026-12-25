import * as Brightness from 'expo-brightness';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

const TAG = 'pass';

/** One step after the other, so putting the brightness back never overtakes raising it. */
let steps: Promise<unknown> = Promise.resolve();
function then(step: () => Promise<unknown>): void {
  // Without brightness control the code is still there to scan.
  steps = steps.then(step).catch(() => {});
}

/** Android lights up this app's window only, and forgets it with the window. */
const android = {
  raise: () => Brightness.setBrightnessAsync(1),
  lower: () => Brightness.restoreSystemBrightnessAsync(),
};

/** An iPhone changes the brightness of the whole phone, so what it was has to be remembered. */
let before: number | null = null;
const iphone = {
  raise: async () => {
    before ??= await Brightness.getBrightnessAsync();
    await Brightness.setBrightnessAsync(1);
  },
  lower: async () => {
    const level = before;
    before = null;
    if (level !== null) await Brightness.setBrightnessAsync(level);
  },
};

/** The browser gives a page no say over the screen's brightness. */
export const CAN_BRIGHTEN = Platform.OS !== 'web';

/**
 * While `on`, the screen is at full brightness and doesn't switch itself off,
 * so a scanner can read the code on it. After that, or when the app is left,
 * both are as they were.
 */
export function useBrightScreen(on: boolean): void {
  useEffect(() => {
    if (!on || !CAN_BRIGHTEN) return;
    const { raise, lower } = Platform.OS === 'ios' ? iphone : android;
    const start = () => {
      then(raise);
      then(() => activateKeepAwakeAsync(TAG));
    };
    const stop = () => {
      then(lower);
      then(() => deactivateKeepAwake(TAG));
    };
    start();
    const watch = AppState.addEventListener('change', (state) =>
      state === 'active' ? start() : stop(),
    );
    return () => {
      watch.remove();
      stop();
    };
  }, [on]);
}
