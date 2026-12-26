import { requireOptionalNativeModule } from 'expo';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { UnistylesRuntime } from 'react-native-unistyles';
import {
  usualVibration,
  vibrationFor,
  type Vibration,
  type VibrationAbilities,
  type VibrationChoice,
} from './vibrations';

/**
 * The one haptics helper. Call `haptic('confirm')` and friends; never call
 * expo-haptics directly from screens.
 *
 * Android plays our own patterns (vibrations.ts) through `modules/vibration`.
 * iOS uses impactAsync / selectionAsync / notificationAsync. Web has no haptics.
 *
 * A tap is felt once. What a button does can vibrate in its own way ("saved",
 * "didn't work"); then the button's own vibration is left out. See `tapWith`.
 */
export type HapticEvent =
  'confirm' | 'reject' | 'tick' | 'toggleOn' | 'toggleOff' | 'tap' | 'longPress' | 'selection';

/** `modules/vibration`, in the Android app only. */
interface PassbookVibration {
  abilities(): VibrationAbilities;
  click(id: number): void;
  strokes(ids: number[], strengths: number[], pauses: number[]): void;
  pulses(times: number[], strengths: number[]): void;
}

const phone = (): PassbookVibration | null =>
  requireOptionalNativeModule<PassbookVibration>('PassbookVibration');

let enabled = true;
let choice: VibrationChoice | null = null;

/** Wired to Settings > Vibrations by the settings store. */
export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

export function hapticsEnabled(): boolean {
  return enabled;
}

/** What this phone's motor can do; null where the app has no patterns of its own. */
export const vibrationAbilities = (): VibrationAbilities | null => phone()?.abilities() ?? null;

/** The version and strength picked on this phone, or null for the usual one. */
export function setVibrationChoice(value: VibrationChoice | null): void {
  choice = value;
}

function play(on: PassbookVibration, v: Vibration): void {
  if ('click' in v) on.click(v.click);
  else if ('strokes' in v)
    on.strokes(
      v.strokes.map(([stroke]) => stroke),
      v.strokes.map(([, strength]) => strength),
      v.strokes.map(([, , pause]) => pause),
    );
  else
    on.pulses(
      v.pulses.map(([ms]) => ms),
      v.pulses.map(([, strength]) => strength),
    );
}

/** Android without the module, which no build of ours is. */
const ANDROID: Record<HapticEvent, Haptics.AndroidHaptics> = {
  confirm: Haptics.AndroidHaptics.Confirm,
  reject: Haptics.AndroidHaptics.Reject,
  tick: Haptics.AndroidHaptics.Segment_Tick,
  toggleOn: Haptics.AndroidHaptics.Toggle_On,
  toggleOff: Haptics.AndroidHaptics.Toggle_Off,
  tap: Haptics.AndroidHaptics.Virtual_Key,
  longPress: Haptics.AndroidHaptics.Long_Press,
  selection: Haptics.AndroidHaptics.Segment_Tick,
};

const IMPACT: Record<'light' | 'medium' | 'heavy', Haptics.ImpactFeedbackStyle> = {
  light: Haptics.ImpactFeedbackStyle.Light,
  medium: Haptics.ImpactFeedbackStyle.Medium,
  heavy: Haptics.ImpactFeedbackStyle.Heavy,
};

function ios(event: HapticEvent, impact: 'light' | 'medium' | 'heavy'): Promise<void> {
  switch (event) {
    case 'confirm':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    case 'reject':
      return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    case 'tick':
    case 'selection':
      return Haptics.selectionAsync();
    case 'longPress':
      return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    default:
      return Haptics.impactAsync(IMPACT[impact]);
  }
}

function vibrate(event: HapticEvent): void {
  if (!enabled || Platform.OS === 'web') return;
  const { haptics } = UnistylesRuntime.getTheme();
  if (event === 'tick' && !haptics.scrubTicks) return;
  const own = Platform.OS === 'android' ? phone() : null;
  if (own) {
    play(own, vibrationFor(event, choice ?? usualVibration(own.abilities())));
    return;
  }
  const run =
    Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(ANDROID[event])
      : ios(event, haptics.impact);
  run.catch(() => {
    // Some devices have no vibrator; haptics are a nicety, never an error.
  });
}

/** Whether the tap being handled right now was felt already; null outside a tap. */
let felt: boolean | null = null;

export function haptic(event: HapticEvent): void {
  // One for each tap. Only that something went wrong is worth a second one.
  if (felt && event !== 'reject') return;
  if (felt === false) felt = true;
  vibrate(event);
}

/**
 * Does what a tap is for, and vibrates once: as the work itself asks, or else
 * with `event`. Not at all when the finger felt it on the way down (`already`),
 * unless the work says that something went wrong.
 */
export function tapWith(event: HapticEvent | undefined, work: () => void, already = false): void {
  const outer = felt;
  felt = already;
  try {
    work();
    if (event) haptic(event);
  } finally {
    felt = outer;
  }
}
