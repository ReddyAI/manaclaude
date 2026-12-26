import { PALETTES, type ColorSlot, type Look, type Palette } from '@manaclaude/shared';
import { CATEGORY_TEXT_LIGHT, PALETTE_COLORS, withAlpha } from './palettes';
import { LOOK_TOKENS, type ColorTokens, type Scheme } from './tokens';

/** Midnight is a theme of its own in each of its colours. */
export type ThemeName = `${Palette | Exclude<Look, 'midnight'>}-${Scheme}`;

function buildTheme(look: Look, scheme: Scheme, name: ThemeName, palette: ColorTokens) {
  const tokens = LOOK_TOKENS[look];
  const tint = scheme === 'dark' ? 0.22 : 0.12;
  const categoryMuted = Object.fromEntries(
    Object.entries(palette.category).map(([slot, hex]) => [slot, withAlpha(hex, tint)]),
  ) as Record<ColorSlot, string>;
  return {
    name,
    look,
    scheme,
    colors: {
      ...palette,
      categoryMuted,
      /** Category colour for text on its own tint (readable in light schemes too). */
      categoryText: scheme === 'light' ? CATEGORY_TEXT_LIGHT : palette.category,
    },
    type: tokens.type,
    space: tokens.space,
    radius: tokens.radius,
    size: tokens.size,
    motion: tokens.motion,
    haptics: tokens.haptics,
    layout: tokens.layout[scheme],
  };
}

export type AppTheme = ReturnType<typeof buildTheme>;

export function themeNameFor(
  look: Look,
  scheme: Scheme,
  palette: Palette = PALETTES[0],
): ThemeName {
  return `${look === 'midnight' ? palette : look}-${scheme}`;
}

const both = (look: Look, colors: Record<Scheme, ColorTokens>, palette?: Palette) =>
  (['dark', 'light'] as const).map((scheme) => {
    const name = themeNameFor(look, scheme, palette);
    return [name, buildTheme(look, scheme, name, colors[scheme])] as const;
  });

export const themes = Object.fromEntries([
  ...PALETTES.flatMap((p) => both('midnight', PALETTE_COLORS[p], p)),
  ...both('warm', LOOK_TOKENS.warm.colors),
  ...both('compact', LOOK_TOKENS.compact.colors),
]) as Record<ThemeName, AppTheme>;

/** Screen-width breakpoints. md and up gets the sidebar and two-column layouts. */
export const breakpoints = {
  xs: 0,
  sm: 600,
  md: 900,
  lg: 1200,
} as const;
