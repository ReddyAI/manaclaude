import { Appearance, Platform, type ColorSchemeName } from 'react-native';
import { UnistylesRuntime } from 'react-native-unistyles';
import type { Settings } from '@manaclaude/shared';
import { themeNameFor } from '../design/themes';
import { savedSettingsNow } from './settingsStore';

/** Puts the saved look and colours, light or dark, on the whole app. */
export function applyAppearance(
  { look, colorScheme, palette }: Pick<Settings, 'look' | 'colorScheme' | 'palette'>,
  system: ColorSchemeName | null = Appearance.getColorScheme() ?? null,
): void {
  const scheme = colorScheme === 'system' ? (system === 'light' ? 'light' : 'dark') : colorScheme;
  const name = themeNameFor(look, scheme, palette);
  if (UnistylesRuntime.themeName !== name) UnistylesRuntime.setTheme(name);
}

// A browser can read the saved look before the first page is drawn. The phone has to wait for its
// storage; the root layout applies the look there while the splash screen is still up.
if (Platform.OS === 'web') {
  const saved = savedSettingsNow();
  if (saved) applyAppearance(saved);
}
