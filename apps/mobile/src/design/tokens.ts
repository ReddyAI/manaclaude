import { PALETTES, type ColorSlot, type Look } from '@manaclaude/shared';
import { CATEGORY_DARK, CATEGORY_LIGHT, PALETTE_COLORS } from './palettes';

/**
 * Design tokens for the three looks. Every component reads these through the
 * active Unistyles theme; screens never hard-code colours or sizes.
 *
 * Midnight: large display numbers, charts first, in the colours you pick (palettes.ts).
 * Warm: warmer palette, card widgets with soft shadows.
 * Compact: short rows, smaller type, dense tables on wide screens.
 */

export type Scheme = 'light' | 'dark';

export interface ColorTokens {
  canvas: string;
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  /** Fill of controls (chips, inputs, secondary buttons). Translucent, so it shows on the page and on cards. */
  fill: string;
  /** The sliding part of a segmented control. See-through in dark schemes: lighter than its track on any surface. */
  segmentThumb: string;
  /** Laid over a row while it is pressed or hovered. */
  pressed: string;
  /** The empty part of a progress bar. */
  track: string;
  border: string;
  borderStrong: string;
  overlay: string;
  text: string;
  textMuted: string;
  textFaint: string;
  textInverse: string;
  accent: string;
  accentMuted: string;
  onAccent: string;
  income: string;
  incomeMuted: string;
  spending: string;
  spendingMuted: string;
  netWorth: string;
  netWorthMuted: string;
  pending: string;
  pendingMuted: string;
  danger: string;
  dangerMuted: string;
  success: string;
  focus: string;
  chartGrid: string;
  chartComparison: string;
  tabBar: string;
  tabActive: string;
  tabInactive: string;
  /** Behind the tab or page you are on, and behind rows that are picked. */
  tabPill: string;
  skeleton: string;
  /** Shadow colour including its opacity; transparent for flat looks. */
  shadow: string;
  category: Record<ColorSlot, string>;
}

export interface TextStyleToken {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
}

export interface TypographyTokens {
  display: TextStyleToken;
  title: TextStyleToken;
  /** Title of a screen opened from another one, beside the back button. */
  pageTitle: TextStyleToken;
  headline: TextStyleToken;
  body: TextStyleToken;
  bodyStrong: TextStyleToken;
  label: TextStyleToken;
  caption: TextStyleToken;
  micro: TextStyleToken;
  amountHero: TextStyleToken;
  amountLarge: TextStyleToken;
  amount: TextStyleToken;
  amountSmall: TextStyleToken;
}

export type TypeVariant = keyof TypographyTokens;

export interface SpaceTokens {
  none: number;
  xxs: number;
  xs: number;
  sm: number;
  md: number;
  lg: number;
  xl: number;
  xxl: number;
  xxxl: number;
}

export interface RadiusTokens {
  none: number;
  sm: number;
  md: number;
  lg: number;
  xl: number;
  pill: number;
}

export interface SizeTokens {
  iconXs: number;
  iconSm: number;
  iconMd: number;
  iconLg: number;
  avatarSm: number;
  avatarMd: number;
  avatarLg: number;
  touchTarget: number;
  rowHeight: number;
  tableRowHeight: number;
  buttonSm: number;
  buttonMd: number;
  buttonLg: number;
  inputHeight: number;
  tabBarHeight: number;
  sidebarWidth: number;
  chartHeight: number;
  chartHeightSmall: number;
  progressHeight: number;
  hairline: number;
  borderWidth: number;
  focusRing: number;
  maxContentWidth: number;
  /** Widest a form or a page of text gets. */
  readableWidth: number;
  /** The list beside a page of settings on a wide screen. */
  settingsListWidth: number;
  sheetHandleWidth: number;
  sheetHandleHeight: number;
  sheetMaxWidth: number;
  /** The widest a month calendar gets, so its days stay close together. */
  calendarMaxWidth: number;
  /** The USD / INR switch at the end of an amount field. */
  currencySwitchWidth: number;
  /** The panel a detail opens in beside a list on wide screens. */
  drawerWidth: number;
  chipHeight: number;
  badgeHeight: number;
  switchWidth: number;
  switchHeight: number;
  dot: number;
  /** A key of the PIN pad, and a dot for each digit. */
  pinKey: number;
  pinDot: number;
}

export interface MotionTokens {
  fast: number;
  normal: number;
  slow: number;
  /** Reanimated spring config for sheets and swipes. */
  spring: { damping: number; stiffness: number; mass: number };
  /** Scale applied to pressed buttons and rows. */
  pressScale: number;
}

/** How strongly haptics fire in this look (Settings can still turn them off). */
export interface HapticTokens {
  /** Tick while scrubbing a chart. */
  scrubTicks: boolean;
  /** Impact strength on iOS for taps. */
  impact: 'light' | 'medium' | 'heavy';
}

export interface LayoutTokens {
  /** Cards: raised (shadow), flat (fill only) or outlined (border). */
  card: 'raised' | 'flat' | 'outlined';
  /** Show transactions as a spreadsheet table on wide screens. */
  denseTables: boolean;
  /** Dashboard puts the big chart first (Midnight) or the widget grid first. */
  chartFirst: boolean;
  /** Elevation used for raised cards. */
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffsetY: number;
  elevation: number;
}

// ---------------------------------------------------------------------------
// Fonts (Inter). Weights are separate font files so Android picks the right one.
// ---------------------------------------------------------------------------

export const FONT = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

function t(
  fontFamily: string,
  fontSize: number,
  lineHeight: number,
  letterSpacing = 0,
): TextStyleToken {
  return { fontFamily, fontSize, lineHeight, letterSpacing };
}

// ---------------------------------------------------------------------------
// Looks
// ---------------------------------------------------------------------------

export interface LookTokens {
  colors: Record<Scheme, ColorTokens>;
  type: TypographyTokens;
  space: SpaceTokens;
  radius: RadiusTokens;
  size: SizeTokens;
  motion: MotionTokens;
  haptics: HapticTokens;
  layout: Record<Scheme, LayoutTokens>;
}

const baseSize: SizeTokens = {
  iconXs: 14,
  iconSm: 16,
  iconMd: 20,
  iconLg: 24,
  avatarSm: 28,
  avatarMd: 36,
  avatarLg: 48,
  touchTarget: 44,
  rowHeight: 60,
  tableRowHeight: 40,
  buttonSm: 32,
  buttonMd: 44,
  buttonLg: 52,
  inputHeight: 48,
  tabBarHeight: 64,
  sidebarWidth: 240,
  chartHeight: 200,
  chartHeightSmall: 72,
  progressHeight: 6,
  hairline: 1,
  borderWidth: 1,
  focusRing: 2,
  maxContentWidth: 1180,
  readableWidth: 760,
  settingsListWidth: 340,
  sheetHandleWidth: 40,
  sheetHandleHeight: 5,
  sheetMaxWidth: 560,
  calendarMaxWidth: 400,
  currencySwitchWidth: 124,
  drawerWidth: 440,
  chipHeight: 32,
  badgeHeight: 22,
  switchWidth: 48,
  switchHeight: 28,
  dot: 8,
  pinKey: 72,
  pinDot: 14,
};

const midnight: LookTokens = {
  // One of the colours it comes in (palettes.ts).
  colors: PALETTE_COLORS[PALETTES[0]],
  type: {
    display: t(FONT.bold, 44, 50, -1.2),
    title: t(FONT.semibold, 26, 32, -0.6),
    pageTitle: t(FONT.semibold, 20, 26, -0.3),
    headline: t(FONT.semibold, 16, 22, -0.2),
    body: t(FONT.regular, 15, 21),
    bodyStrong: t(FONT.medium, 15, 21),
    label: t(FONT.medium, 13, 17),
    caption: t(FONT.regular, 12, 16),
    micro: t(FONT.semibold, 11, 14, 0.4),
    amountHero: t(FONT.semibold, 46, 52, -1.4),
    amountLarge: t(FONT.semibold, 28, 34, -0.6),
    amount: t(FONT.medium, 15, 21),
    amountSmall: t(FONT.medium, 13, 17),
  },
  space: { none: 0, xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 },
  radius: { none: 0, sm: 8, md: 14, lg: 20, xl: 28, pill: 999 },
  size: { ...baseSize, rowHeight: 64, chartHeight: 220 },
  motion: {
    fast: 140,
    normal: 240,
    slow: 420,
    spring: { damping: 22, stiffness: 220, mass: 1 },
    pressScale: 0.97,
  },
  haptics: { scrubTicks: true, impact: 'light' },
  layout: {
    dark: {
      card: 'flat',
      denseTables: false,
      chartFirst: true,
      shadowOpacity: 0,
      shadowRadius: 0,
      shadowOffsetY: 0,
      elevation: 0,
    },
    light: {
      card: 'raised',
      denseTables: false,
      chartFirst: true,
      shadowOpacity: 0.06,
      shadowRadius: 16,
      shadowOffsetY: 4,
      elevation: 2,
    },
  },
};

const warm: LookTokens = {
  colors: {
    light: {
      canvas: '#F7F3EE',
      surface: '#FFFFFF',
      surfaceRaised: '#FFFFFF',
      surfaceSunken: '#EFE8DF',
      fill: 'rgba(91,60,30,0.08)',
      segmentThumb: '#FFFFFF',
      pressed: 'rgba(91,60,30,0.05)',
      track: 'rgba(91,60,30,0.12)',
      border: '#E8DFD4',
      borderStrong: '#D8CBBB',
      overlay: 'rgba(43,33,24,0.40)',
      text: '#2A2119',
      textMuted: '#62564A',
      textFaint: '#6F665B',
      textInverse: '#FFFFFF',
      accent: '#A04820',
      accentMuted: 'rgba(160,72,32,0.12)',
      onAccent: '#FFFFFF',
      income: '#257044',
      incomeMuted: 'rgba(37,112,68,0.12)',
      spending: '#AF3C37',
      spendingMuted: 'rgba(175,60,55,0.10)',
      netWorth: '#3963A4',
      netWorthMuted: 'rgba(57,99,164,0.12)',
      pending: '#7E5A12',
      pendingMuted: 'rgba(126,90,18,0.14)',
      danger: '#B43630',
      dangerMuted: 'rgba(180,54,48,0.10)',
      success: '#257044',
      focus: '#A04820',
      chartGrid: '#EFE7DD',
      chartComparison: '#CDBEAD',
      tabBar: '#FFFFFF',
      tabActive: '#A04820',
      tabInactive: '#6F655B',
      tabPill: 'rgba(160,72,32,0.12)',
      skeleton: '#EFE8DF',
      shadow: 'rgba(91,60,30,0.09)',
      category: CATEGORY_LIGHT,
    },
    dark: {
      canvas: '#17130F',
      surface: '#221C17',
      surfaceRaised: '#2B241E',
      surfaceSunken: '#120F0C',
      fill: 'rgba(255,236,214,0.08)',
      segmentThumb: 'rgba(255,236,214,0.16)',
      pressed: 'rgba(255,236,214,0.05)',
      track: 'rgba(255,236,214,0.11)',
      border: '#362D25',
      borderStrong: '#4A3F34',
      overlay: 'rgba(10,7,4,0.66)',
      text: '#F3ECE3',
      textMuted: '#BFB2A3',
      textFaint: '#978B7F',
      textInverse: '#17130F',
      accent: '#F08A55',
      accentMuted: 'rgba(240,138,85,0.16)',
      onAccent: '#1B120C',
      income: '#5CC487',
      incomeMuted: 'rgba(92,196,135,0.16)',
      spending: '#F07C72',
      spendingMuted: 'rgba(240,124,114,0.14)',
      netWorth: '#7FA6E8',
      netWorthMuted: 'rgba(127,166,232,0.16)',
      pending: '#E8B94A',
      pendingMuted: 'rgba(232,185,74,0.16)',
      danger: '#F27E75',
      dangerMuted: 'rgba(242,126,117,0.14)',
      success: '#5CC487',
      focus: '#F08A55',
      chartGrid: '#2E271F',
      chartComparison: '#5C5045',
      tabBar: '#1C1713',
      tabActive: '#F08A55',
      tabInactive: '#978B7F',
      tabPill: 'rgba(240,138,85,0.16)',
      skeleton: '#2B241E',
      shadow: 'rgba(0,0,0,0.35)',
      category: CATEGORY_DARK,
    },
  },
  type: {
    display: t(FONT.bold, 36, 42, -0.8),
    title: t(FONT.semibold, 24, 30, -0.4),
    pageTitle: t(FONT.semibold, 20, 26, -0.3),
    headline: t(FONT.semibold, 16, 22, -0.1),
    body: t(FONT.regular, 15, 21),
    bodyStrong: t(FONT.medium, 15, 21),
    label: t(FONT.medium, 13, 17),
    caption: t(FONT.regular, 12, 16),
    micro: t(FONT.semibold, 11, 14, 0.3),
    amountHero: t(FONT.bold, 38, 44, -0.9),
    amountLarge: t(FONT.semibold, 24, 30, -0.4),
    amount: t(FONT.medium, 15, 21),
    amountSmall: t(FONT.medium, 13, 17),
  },
  space: { none: 0, xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 },
  radius: { none: 0, sm: 6, md: 10, lg: 16, xl: 22, pill: 999 },
  size: { ...baseSize, rowHeight: 60 },
  motion: {
    fast: 120,
    normal: 220,
    slow: 360,
    spring: { damping: 24, stiffness: 240, mass: 1 },
    pressScale: 0.98,
  },
  haptics: { scrubTicks: true, impact: 'light' },
  layout: {
    light: {
      card: 'raised',
      denseTables: false,
      chartFirst: false,
      shadowOpacity: 0.07,
      shadowRadius: 12,
      shadowOffsetY: 3,
      elevation: 2,
    },
    dark: {
      card: 'raised',
      denseTables: false,
      chartFirst: false,
      shadowOpacity: 0.3,
      shadowRadius: 10,
      shadowOffsetY: 3,
      elevation: 3,
    },
  },
};

const compact: LookTokens = {
  colors: {
    light: {
      canvas: '#F3F4F6',
      surface: '#FFFFFF',
      surfaceRaised: '#FFFFFF',
      surfaceSunken: '#ECEEF2',
      fill: 'rgba(17,24,39,0.05)',
      segmentThumb: '#FFFFFF',
      pressed: 'rgba(17,24,39,0.035)',
      track: 'rgba(17,24,39,0.09)',
      border: '#E1E4EA',
      borderStrong: '#C9CED8',
      overlay: 'rgba(17,24,39,0.40)',
      text: '#1B1F27',
      textMuted: '#5D6573',
      textFaint: '#656B75',
      textInverse: '#FFFFFF',
      accent: '#5146D9',
      accentMuted: 'rgba(81,70,217,0.10)',
      onAccent: '#FFFFFF',
      income: '#137438',
      incomeMuted: 'rgba(19,116,56,0.10)',
      spending: '#BF2E2A',
      spendingMuted: 'rgba(191,46,42,0.08)',
      netWorth: '#1D63C9',
      netWorthMuted: 'rgba(29,99,201,0.10)',
      pending: '#8A5B00',
      pendingMuted: 'rgba(138,91,0,0.10)',
      danger: '#BF2E2A',
      dangerMuted: 'rgba(191,46,42,0.08)',
      success: '#137438',
      focus: '#5146D9',
      chartGrid: '#E8EAEE',
      chartComparison: '#B9C0CC',
      tabBar: '#FFFFFF',
      tabActive: '#5146D9',
      tabInactive: '#646B77',
      tabPill: 'rgba(81,70,217,0.10)',
      skeleton: '#ECEEF2',
      shadow: 'rgba(0,0,0,0)',
      category: CATEGORY_LIGHT,
    },
    dark: {
      canvas: '#0E1116',
      surface: '#161A21',
      surfaceRaised: '#1C212A',
      surfaceSunken: '#0A0D11',
      fill: 'rgba(255,255,255,0.07)',
      segmentThumb: 'rgba(255,255,255,0.15)',
      pressed: 'rgba(255,255,255,0.045)',
      track: 'rgba(255,255,255,0.10)',
      border: '#2A303B',
      borderStrong: '#3A4250',
      overlay: 'rgba(0,0,0,0.6)',
      text: '#E4E8EE',
      textMuted: '#A3ACBB',
      textFaint: '#838997',
      textInverse: '#0E1116',
      accent: '#9892FF',
      accentMuted: 'rgba(152,146,255,0.16)',
      onAccent: '#0E1116',
      income: '#4CC27A',
      incomeMuted: 'rgba(76,194,122,0.14)',
      spending: '#F2706A',
      spendingMuted: 'rgba(242,112,106,0.12)',
      netWorth: '#6EA8FF',
      netWorthMuted: 'rgba(110,168,255,0.14)',
      pending: '#E0B341',
      pendingMuted: 'rgba(224,179,65,0.14)',
      danger: '#F2706A',
      dangerMuted: 'rgba(242,112,106,0.12)',
      success: '#4CC27A',
      focus: '#8B83FF',
      chartGrid: '#232934',
      chartComparison: '#4A5262',
      tabBar: '#12161C',
      tabActive: '#8B83FF',
      tabInactive: '#838997',
      tabPill: 'rgba(152,146,255,0.16)',
      skeleton: '#1C212A',
      shadow: 'rgba(0,0,0,0)',
      category: CATEGORY_DARK,
    },
  },
  type: {
    display: t(FONT.semibold, 28, 34, -0.5),
    title: t(FONT.semibold, 20, 26, -0.3),
    pageTitle: t(FONT.semibold, 16, 22, -0.2),
    headline: t(FONT.semibold, 14, 19),
    body: t(FONT.regular, 13, 18),
    bodyStrong: t(FONT.medium, 13, 18),
    label: t(FONT.medium, 12, 16),
    caption: t(FONT.regular, 11, 14),
    micro: t(FONT.semibold, 10, 13, 0.3),
    amountHero: t(FONT.semibold, 30, 36, -0.6),
    amountLarge: t(FONT.semibold, 20, 26, -0.3),
    amount: t(FONT.medium, 13, 18),
    amountSmall: t(FONT.medium, 12, 16),
  },
  space: { none: 0, xxs: 2, xs: 3, sm: 6, md: 8, lg: 12, xl: 16, xxl: 24, xxxl: 32 },
  radius: { none: 0, sm: 4, md: 6, lg: 8, xl: 12, pill: 999 },
  size: {
    ...baseSize,
    iconMd: 18,
    iconLg: 20,
    avatarSm: 22,
    avatarMd: 28,
    avatarLg: 40,
    rowHeight: 44,
    tableRowHeight: 32,
    buttonSm: 28,
    buttonMd: 36,
    buttonLg: 44,
    inputHeight: 38,
    tabBarHeight: 56,
    sidebarWidth: 208,
    chartHeight: 160,
    chartHeightSmall: 56,
    progressHeight: 5,
    chipHeight: 26,
    badgeHeight: 18,
    switchWidth: 40,
    switchHeight: 24,
    dot: 6,
  },
  motion: {
    fast: 90,
    normal: 160,
    slow: 240,
    spring: { damping: 28, stiffness: 320, mass: 1 },
    pressScale: 0.99,
  },
  haptics: { scrubTicks: false, impact: 'light' },
  layout: {
    light: {
      card: 'outlined',
      denseTables: true,
      chartFirst: false,
      shadowOpacity: 0,
      shadowRadius: 0,
      shadowOffsetY: 0,
      elevation: 0,
    },
    dark: {
      card: 'outlined',
      denseTables: true,
      chartFirst: false,
      shadowOpacity: 0,
      shadowRadius: 0,
      shadowOffsetY: 0,
      elevation: 0,
    },
  },
};

export const LOOK_TOKENS: Record<Look, LookTokens> = { midnight, warm, compact };

export const LOOK_LABELS: Record<Look, { name: string; description: string }> = {
  midnight: { name: 'Midnight', description: 'Big numbers, charts first' },
  warm: { name: 'Warm', description: 'Soft cream tones and card widgets' },
  compact: { name: 'Compact', description: 'Dense rows and tables for big screens' },
};
