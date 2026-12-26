import type { ColorSlot, Palette } from '@manaclaude/shared';
import type { ColorTokens, Scheme } from './tokens';

/**
 * The colours the Midnight look comes in, each for dark and light, and the
 * category colours. Settings, Appearance switches between them; Warm and
 * Compact have colours of their own (tokens.ts).
 */

/** "#7AA2FF" + 0.16 -> "rgba(122,162,255,0.16)" */
export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

// ---------------------------------------------------------------------------
// Category colour slots, tuned per scheme.
// ---------------------------------------------------------------------------

export const CATEGORY_DARK: Record<ColorSlot, string> = {
  c1: '#7AA2FF',
  c2: '#F6C45B',
  c3: '#5FD4C4',
  c4: '#C59BFF',
  c5: '#6FD98C',
  c6: '#FF9671',
  c7: '#E5A46C',
  c8: '#F38BB6',
  c9: '#8EC5FF',
  c10: '#B8C46A',
  c11: '#FF8FA3',
  c12: '#9FA8FF',
};

/** Livelier, for greys that have no colour of their own. */
const CATEGORY_VIVID: Record<ColorSlot, string> = {
  c1: '#6EA8FF',
  c2: '#FFC24B',
  c3: '#3FD6C6',
  c4: '#B794FF',
  c5: '#63DB83',
  c6: '#FF8A5C',
  c7: '#E3A872',
  c8: '#FF86B8',
  c9: '#6CCBFF',
  c10: '#C5D25C',
  c11: '#FF7F92',
  c12: '#9AA2FF',
};

export const CATEGORY_LIGHT: Record<ColorSlot, string> = {
  c1: '#3D6FE0',
  c2: '#C98A12',
  c3: '#14958A',
  c4: '#8A55D6',
  c5: '#2E9E55',
  c6: '#DD5A31',
  c7: '#A86A2D',
  c8: '#C94683',
  c9: '#2F86D6',
  c10: '#7C8A1E',
  c11: '#D2405F',
  c12: '#5A63D8',
};

/**
 * Category colours for text on their own light tint (initials in a tinted
 * circle): CATEGORY_LIGHT darkened just enough for 4.5:1 on that tint.
 */
export const CATEGORY_TEXT_LIGHT: Record<ColorSlot, string> = {
  c1: '#315AB5',
  c2: '#81580C',
  c3: '#0E6A62',
  c4: '#7347B2',
  c5: '#206D3B',
  c6: '#9F4123',
  c7: '#855424',
  c8: '#9F3767',
  c9: '#22629C',
  c10: '#5B6516',
  c11: '#A6334B',
  c12: '#4C53B5',
};

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

/** What makes one palette different; everything else follows from it. */
interface Parts {
  canvas: string;
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  tabBar: string;
  accent: string;
  onAccent: string;
  /** The accent, unless it should differ. */
  netWorth?: string;
  income?: string;
  pending?: string;
  /** Text without its strength: white on dark, black on light. */
  ink?: string;
}

function dark(p: Parts): ColorTokens {
  const { accent, netWorth = accent, income = '#3ED598', pending = '#FFC83D', ink = '#FFFFFF' } = p;
  const spending = '#FF6B66';
  const danger = '#FF625C';
  return {
    canvas: p.canvas,
    surface: p.surface,
    surfaceRaised: p.surfaceRaised,
    surfaceSunken: p.surfaceSunken,
    fill: 'rgba(255,255,255,0.09)',
    segmentThumb: 'rgba(255,255,255,0.19)',
    pressed: 'rgba(255,255,255,0.05)',
    track: 'rgba(255,255,255,0.12)',
    border: 'rgba(255,255,255,0.09)',
    borderStrong: 'rgba(255,255,255,0.18)',
    overlay: 'rgba(0,0,0,0.68)',
    text: withAlpha(ink, 0.95),
    textMuted: withAlpha(ink, 0.66),
    textFaint: withAlpha(ink, 0.53),
    textInverse: p.canvas,
    accent,
    accentMuted: withAlpha(accent, 0.15),
    onAccent: p.onAccent,
    income,
    incomeMuted: withAlpha(income, 0.16),
    spending,
    spendingMuted: withAlpha(spending, 0.14),
    netWorth,
    netWorthMuted: withAlpha(netWorth, 0.15),
    pending,
    pendingMuted: withAlpha(pending, 0.16),
    danger,
    dangerMuted: withAlpha(danger, 0.115),
    success: income,
    focus: accent,
    chartGrid: 'rgba(255,255,255,0.07)',
    chartComparison: 'rgba(255,255,255,0.30)',
    tabBar: p.tabBar,
    tabActive: withAlpha(ink, 0.96),
    tabInactive: withAlpha(ink, 0.53),
    tabPill: 'rgba(255,255,255,0.13)',
    skeleton: 'rgba(255,255,255,0.07)',
    shadow: 'rgba(0,0,0,0)',
    category: CATEGORY_VIVID,
  };
}

function light(p: Omit<Parts, 'surface' | 'surfaceRaised' | 'tabBar' | 'onAccent'>): ColorTokens {
  const { accent, netWorth = accent, income = '#0B7548', pending = '#855B00', ink = '#000000' } = p;
  const spending = '#BE322C';
  const danger = '#C02A24';
  return {
    canvas: p.canvas,
    surface: '#FFFFFF',
    surfaceRaised: '#FFFFFF',
    surfaceSunken: p.surfaceSunken,
    fill: 'rgba(0,0,0,0.05)',
    segmentThumb: '#FFFFFF',
    pressed: 'rgba(0,0,0,0.035)',
    track: 'rgba(0,0,0,0.08)',
    border: 'rgba(0,0,0,0.08)',
    borderStrong: 'rgba(0,0,0,0.16)',
    overlay: 'rgba(0,0,0,0.42)',
    text: withAlpha(ink, 0.9),
    textMuted: withAlpha(ink, 0.61),
    textFaint: withAlpha(ink, 0.57),
    textInverse: '#FFFFFF',
    accent,
    accentMuted: withAlpha(accent, 0.1),
    onAccent: '#FFFFFF',
    income,
    incomeMuted: withAlpha(income, 0.1),
    spending,
    spendingMuted: withAlpha(spending, 0.09),
    netWorth,
    netWorthMuted: withAlpha(netWorth, 0.1),
    pending,
    pendingMuted: withAlpha(pending, 0.11),
    danger,
    dangerMuted: withAlpha(danger, 0.09),
    success: income,
    focus: accent,
    chartGrid: 'rgba(0,0,0,0.06)',
    chartComparison: 'rgba(0,0,0,0.26)',
    tabBar: '#FFFFFF',
    tabActive: withAlpha(ink, 0.92),
    tabInactive: withAlpha(ink, 0.57),
    tabPill: 'rgba(0,0,0,0.07)',
    skeleton: 'rgba(0,0,0,0.06)',
    shadow: 'rgba(0,0,0,0.07)',
    category: CATEGORY_LIGHT,
  };
}

export const PALETTE_COLORS: Record<Palette, Record<Scheme, ColorTokens>> = {
  graphite: {
    dark: dark({
      canvas: '#0B0B0D',
      surface: '#18181B',
      surfaceRaised: '#232327',
      surfaceSunken: '#060607',
      tabBar: '#111113',
      accent: '#5E9EFF',
      onAccent: '#05101F',
    }),
    light: light({ canvas: '#F5F5F7', surfaceSunken: '#EBEBEE', accent: '#1659D6' }),
  },
  black: {
    dark: dark({
      canvas: '#000000',
      surface: '#141414',
      surfaceRaised: '#202020',
      surfaceSunken: '#0A0A0A',
      tabBar: '#0A0A0A',
      accent: '#FFFFFF',
      onAccent: '#000000',
      netWorth: '#8FB8FF',
    }),
    light: light({
      canvas: '#F7F7F7',
      surfaceSunken: '#ECECEC',
      accent: '#141414',
      netWorth: '#2E62C9',
    }),
  },
  gold: {
    dark: dark({
      canvas: '#0E0D0B',
      surface: '#1B1916',
      surfaceRaised: '#26231F',
      surfaceSunken: '#080706',
      tabBar: '#141210',
      accent: '#EBC670',
      onAccent: '#1A1304',
      // Yellow would pass for the accent.
      pending: '#FFA057',
      ink: '#F7F3EA',
    }),
    light: light({
      canvas: '#F8F6F1',
      surfaceSunken: '#EEEAE1',
      accent: '#7C5C0E',
      pending: '#9A4B0B',
    }),
  },
  teal: {
    dark: dark({
      canvas: '#070B0B',
      surface: '#121919',
      surfaceRaised: '#1C2525',
      surfaceSunken: '#040707',
      tabBar: '#0C1212',
      accent: '#2ED9C3',
      onAccent: '#02130F',
      income: '#7BE07A',
    }),
    light: light({
      canvas: '#F3F7F6',
      surfaceSunken: '#E8EEEC',
      accent: '#0A736A',
      income: '#26701C',
    }),
  },
  lime: {
    dark: dark({
      canvas: '#0B0C0A',
      surface: '#171915',
      surfaceRaised: '#22251F',
      surfaceSunken: '#060705',
      tabBar: '#10120E',
      accent: '#CDF24E',
      onAccent: '#11150A',
      income: '#4FD9A0',
    }),
    light: light({ canvas: '#F5F7F1', surfaceSunken: '#EAEEE2', accent: '#4C6600' }),
  },
  // What Midnight looked like before there was a choice, as the brief asked for it.
  navy: {
    dark: {
      canvas: '#000814',
      surface: '#08142A',
      surfaceRaised: '#0F1E3A',
      surfaceSunken: '#030B1A',
      fill: 'rgba(255,255,255,0.08)',
      segmentThumb: 'rgba(150,180,255,0.22)',
      pressed: 'rgba(255,255,255,0.05)',
      track: 'rgba(255,255,255,0.10)',
      border: 'rgba(255,255,255,0.08)',
      borderStrong: 'rgba(255,255,255,0.16)',
      overlay: 'rgba(0,4,12,0.72)',
      text: 'rgba(255,255,255,0.90)',
      textMuted: 'rgba(255,255,255,0.62)',
      textFaint: 'rgba(255,255,255,0.47)',
      textInverse: '#000814',
      accent: '#699FFF',
      accentMuted: 'rgba(105,159,255,0.18)',
      onAccent: '#000814',
      income: '#3DDC97',
      incomeMuted: 'rgba(61,220,151,0.16)',
      spending: '#FF6B6B',
      spendingMuted: 'rgba(255,107,107,0.16)',
      netWorth: '#5AA9FF',
      netWorthMuted: 'rgba(90,169,255,0.16)',
      pending: '#FFD23F',
      pendingMuted: 'rgba(255,210,63,0.16)',
      danger: '#FF5C5C',
      dangerMuted: 'rgba(255,92,92,0.16)',
      success: '#3DDC97',
      focus: '#8AB4FF',
      chartGrid: 'rgba(255,255,255,0.07)',
      chartComparison: 'rgba(255,255,255,0.28)',
      tabBar: '#030B1A',
      tabActive: 'rgba(255,255,255,0.95)',
      tabInactive: 'rgba(255,255,255,0.47)',
      tabPill: 'rgba(105,159,255,0.18)',
      skeleton: 'rgba(255,255,255,0.06)',
      shadow: 'rgba(0,0,0,0)',
      category: CATEGORY_DARK,
    },
    light: {
      canvas: '#F5F7FB',
      surface: '#FFFFFF',
      surfaceRaised: '#FFFFFF',
      surfaceSunken: '#EBEFF6',
      fill: 'rgba(0,8,20,0.05)',
      segmentThumb: '#FFFFFF',
      pressed: 'rgba(0,8,20,0.035)',
      track: 'rgba(0,8,20,0.08)',
      border: 'rgba(0,8,20,0.08)',
      borderStrong: 'rgba(0,8,20,0.16)',
      overlay: 'rgba(0,8,20,0.40)',
      text: 'rgba(0,8,20,0.92)',
      textMuted: 'rgba(0,8,20,0.60)',
      textFaint: 'rgba(0,8,20,0.57)',
      textInverse: '#FFFFFF',
      accent: '#1F5FE0',
      accentMuted: 'rgba(31,95,224,0.10)',
      onAccent: '#FFFFFF',
      income: '#0B7552',
      incomeMuted: 'rgba(11,117,82,0.10)',
      spending: '#BB3434',
      spendingMuted: 'rgba(187,52,52,0.10)',
      netWorth: '#1C63C8',
      netWorthMuted: 'rgba(28,99,200,0.10)',
      pending: '#826000',
      pendingMuted: 'rgba(130,96,0,0.12)',
      danger: '#C22828',
      dangerMuted: 'rgba(194,40,40,0.10)',
      success: '#0B7552',
      focus: '#1F5FE0',
      chartGrid: 'rgba(0,8,20,0.06)',
      chartComparison: 'rgba(0,8,20,0.25)',
      tabBar: '#FFFFFF',
      tabActive: 'rgba(0,8,20,0.92)',
      tabInactive: 'rgba(0,8,20,0.57)',
      tabPill: 'rgba(31,95,224,0.10)',
      skeleton: 'rgba(0,8,20,0.06)',
      shadow: 'rgba(0,8,20,0.07)',
      category: CATEGORY_LIGHT,
    },
  },
};

export const PALETTE_LABELS: Record<Palette, string> = {
  graphite: 'Graphite',
  black: 'Black',
  gold: 'Gold',
  teal: 'Teal',
  lime: 'Lime',
  navy: 'Navy',
};
