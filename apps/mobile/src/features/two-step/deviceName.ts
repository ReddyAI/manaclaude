import { Platform } from 'react-native';

/** What this phone or browser is called in the list of devices. */
export function deviceName(): string {
  if (Platform.OS === 'web') return browserName(globalThis.navigator?.userAgent ?? '');
  const { Brand = '', Model = '' } = Platform.constants as { Brand?: string; Model?: string };
  return phoneName(Brand, Model);
}

/** "Pixel 9" says its maker already; "SM-S000" needs it in front. */
export function phoneName(brand: string, model: string): string {
  const maker = brand.trim();
  const name = model.trim();
  if (!name) return maker || 'Android phone';
  if (!maker || maker.toLowerCase() === 'google') return name;
  if (name.toLowerCase().startsWith(maker.toLowerCase())) return name;
  return `${maker[0]!.toUpperCase()}${maker.slice(1)} ${name}`;
}

/** In this order: Edge and Opera also say Chrome, and Chrome also says Safari. */
const BROWSERS: readonly [RegExp, string][] = [
  [/\bEdgA?\//, 'Edge'],
  [/\bOPR\//, 'Opera'],
  [/\bFirefox\//, 'Firefox'],
  [/\b(?:Chrome|CriOS)\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];
const SYSTEMS: readonly [RegExp, string][] = [
  [/\bAndroid\b/, 'Android'],
  [/\b(?:iPhone|iPad)\b/, 'iPhone or iPad'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b/, 'Mac'],
  [/\bCrOS\b/, 'Chromebook'],
  [/\bLinux\b/, 'Linux'],
];

export function browserName(userAgent: string): string {
  const which = (list: readonly [RegExp, string][]) => list.find(([r]) => r.test(userAgent))?.[1];
  const system = which(SYSTEMS);
  return `${which(BROWSERS) ?? 'Browser'}${system ? ` on ${system}` : ''}`;
}
