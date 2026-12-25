import { Platform } from 'react-native';
import { StyleSheet, UnistyleDependency } from 'react-native-unistyles';
import { breakpoints, themes } from './themes';

type AppThemes = typeof themes;
type AppBreakpoints = typeof breakpoints;

declare module 'react-native-unistyles' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  export interface UnistylesThemes extends AppThemes {}
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  export interface UnistylesBreakpoints extends AppBreakpoints {}
}

StyleSheet.configure({
  themes,
  breakpoints,
  settings: {
    // The saved look replaces this before anything is drawn (see data/appearance.ts).
    initialTheme: 'midnight-dark',
  },
});

/**
 * In a browser, Unistyles works a StyleSheet out again after a change of look only when one of its
 * plain styles reads the theme. A StyleSheet made of functions alone (the text sizes, the buttons)
 * kept the sizes of the look the app started in, so here each one gets a plain style that does.
 * The phone works every StyleSheet out again by itself.
 */
if (Platform.OS === 'web') {
  type Sheet = (...args: unknown[]) => object;
  const create = StyleSheet.create as unknown as (sheet: object) => object;
  const followsLook = { uni__dependencies: [UnistyleDependency.Theme] };
  StyleSheet.create = ((sheet: object | Sheet) =>
    create(
      typeof sheet === 'function'
        ? (...args: unknown[]) => ({ ...sheet(...args), followsLook })
        : sheet,
    )) as unknown as typeof StyleSheet.create;
}
