import type { HapticEvent } from './haptics';

/**
 * How each vibration feels: three versions to choose from, each in three
 * strengths. Android plays them through `modules/vibration`.
 */

/** 'crisp': single strokes of the motor. 'full': pulses. 'phone': the clicks its maker tuned. */
export const VIBRATION_STYLES = ['crisp', 'full', 'phone'] as const;
export type VibrationStyle = (typeof VIBRATION_STYLES)[number];

export const VIBRATION_STRENGTHS = ['light', 'medium', 'strong'] as const;
export type VibrationStrength = (typeof VIBRATION_STRENGTHS)[number];

export interface VibrationChoice {
  style: VibrationStyle;
  strength: VibrationStrength;
}

export type Vibration =
  | { click: number }
  /** Which stroke, its strength from 0 to 1, and the pause before it in ms. */
  | { strokes: readonly (readonly [stroke: number, strength: number, pause: number])[] }
  /** For how many ms, and how strong from 0 to 255. 0 is a pause. */
  | { pulses: readonly (readonly [ms: number, strength: number])[] };

/** Android's numbers for its ready-made clicks (VibrationEffect.EFFECT_...). */
const CLICK = { click: 0 };
const DOUBLE_CLICK = { click: 1 };
const TICK = { click: 2 };
const HEAVY_CLICK = { click: 5 };

/** And for single strokes (VibrationEffect.Composition.PRIMITIVE_...). */
const STROKE = { click: 1, thud: 2, tick: 7 } as const;

const PHONE: Record<VibrationStrength, Record<Exclude<HapticEvent, 'reject'>, Vibration>> = {
  light: {
    tap: TICK,
    selection: TICK,
    tick: TICK,
    toggleOn: TICK,
    toggleOff: TICK,
    longPress: CLICK,
    confirm: DOUBLE_CLICK,
  },
  medium: {
    tap: CLICK,
    selection: TICK,
    tick: TICK,
    toggleOn: CLICK,
    toggleOff: TICK,
    longPress: HEAVY_CLICK,
    confirm: DOUBLE_CLICK,
  },
  strong: {
    tap: HEAVY_CLICK,
    selection: CLICK,
    tick: TICK,
    toggleOn: HEAVY_CLICK,
    toggleOff: CLICK,
    longPress: HEAVY_CLICK,
    confirm: DOUBLE_CLICK,
  },
};

const PART: Record<VibrationStrength, number> = { light: 0.35, medium: 0.6, strong: 1 };
const LEVEL: Record<VibrationStrength, number> = { light: 110, medium: 170, strong: 255 };

function crisp(event: HapticEvent, s: number): Vibration {
  const strokes = (...list: [keyof typeof STROKE, number, number?][]): Vibration => ({
    strokes: list.map(([name, part, pause = 0]) => [STROKE[name], part * s, pause] as const),
  });
  switch (event) {
    case 'tap':
    case 'toggleOn':
      return strokes(['click', 1]);
    case 'selection':
    case 'toggleOff':
      return strokes(['tick', 1]);
    case 'tick':
      return strokes(['tick', 0.5]);
    case 'longPress':
      return strokes(['thud', 0.8]);
    case 'confirm':
      return strokes(['click', 0.7], ['click', 1, 80]);
    case 'reject':
      return strokes(['thud', 1], ['thud', 0.8, 60]);
  }
}

function full(event: HapticEvent, s: number): Vibration {
  const one = (ms: number): Vibration => ({ pulses: [[ms, s]] });
  switch (event) {
    case 'tap':
      return one(16);
    case 'selection':
    case 'toggleOff':
      return one(10);
    case 'tick':
      return one(6);
    case 'toggleOn':
      return one(18);
    case 'longPress':
      return one(28);
    // Two short ones: saved.
    case 'confirm':
      return {
        pulses: [
          [12, s],
          [55, 0],
          [18, s],
        ],
      };
    // Two long ones: it didn't work.
    case 'reject':
      return {
        pulses: [
          [28, s],
          [60, 0],
          [40, s],
        ],
      };
  }
}

export function vibrationFor(event: HapticEvent, { style, strength }: VibrationChoice): Vibration {
  if (style === 'crisp') return crisp(event, PART[strength]);
  // The ready-made clicks have none that says something went wrong.
  if (style === 'full' || event === 'reject') return full(event, LEVEL[strength]);
  return PHONE[strength][event];
}

/** What the phone's motor can do, from `modules/vibration`. */
export interface VibrationAbilities {
  clicks: boolean;
  strokes: boolean;
  pulses: boolean;
}

/** Whether a version comes out as it should. Without a strength of its own, a pulse is always as strong as it gets. */
export const canPlay = (style: VibrationStyle, can: VibrationAbilities): boolean =>
  style === 'crisp' ? can.strokes : style === 'full' ? can.pulses : can.clicks;

/** The version it starts with: the best one this phone has. */
export const usualVibration = (can: VibrationAbilities): VibrationChoice => ({
  style: VIBRATION_STYLES.find((s) => canPlay(s, can)) ?? 'phone',
  strength: 'strong',
});
