import { Platform } from 'react-native';

/** What the browser tells us, so the checks below can be tested without a real browser. */
export interface BrowserInfo {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  /** Safari's own flag for a page opened from the home screen. */
  standalone?: boolean;
  /** Other browsers report the installed app through this media query. */
  displayModeStandalone: boolean;
}

export type InstallState =
  /** Not a web build: the Android app or a native iOS build. */
  | 'native'
  /** Already running as an app from the home screen. */
  | 'installed'
  /** Safari on an iPhone or iPad, in a normal tab. */
  | 'ios-safari'
  /** Another browser on an iPhone or iPad, which can't add to the home screen on older iOS. */
  | 'ios-other'
  /** A desktop or Android browser. */
  | 'other-browser';

export function readBrowserInfo(): BrowserInfo | null {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { standalone?: boolean };
  const media =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(display-mode: standalone)').matches
      : false;
  return {
    userAgent: nav.userAgent ?? '',
    platform: nav.platform ?? '',
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    standalone: nav.standalone,
    displayModeStandalone: media,
  };
}

/** iPads report a Mac platform since iPadOS 13, so a touch screen gives them away. */
export function isAppleMobile(info: BrowserInfo): boolean {
  if (/iPhone|iPad|iPod/.test(info.userAgent)) return true;
  return info.platform === 'MacIntel' && info.maxTouchPoints > 1;
}

export function installState(info: BrowserInfo | null): InstallState {
  if (!info) return 'native';
  if (info.standalone === true || info.displayModeStandalone) return 'installed';
  if (!isAppleMobile(info)) return 'other-browser';
  // Chrome, Firefox and Edge on iOS add their own tag to the user agent.
  return /CriOS|FxiOS|EdgiOS|OPiOS/.test(info.userAgent) ? 'ios-other' : 'ios-safari';
}

/** The steps to add the web app to an iPhone or iPad home screen. */
export const IOS_STEPS = [
  'Open this page in Safari.',
  'Tap the Share button (the square with an arrow pointing up).',
  'Scroll down and tap Add to Home Screen, then tap Add.',
  'Open Billionaire from its new icon on your home screen.',
  "Enter your backend address and token again in Settings, Backend. The home-screen app keeps its own storage, separate from Safari's.",
] as const;
