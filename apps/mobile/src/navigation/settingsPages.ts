/**
 * The pages of Settings, by the last part of their address (/settings/backend).
 * Kept with the navigation so breadcrumbs and links can name one without
 * loading the screens.
 */
export const SETTINGS_PAGES = {
  appearance: 'Appearance',
  display: 'Display',
  budgets: 'Budgets and planning',
  money: 'How money counts',
  review: 'What to ask me about',
  rates: 'Exchange rates',
  export: 'Export your data',
  lock: 'Lock',
  ai: 'AI',
  backend: 'Backend',
} as const;

export type SettingsPage = keyof typeof SETTINGS_PAGES;

export const settingsPath = (page: SettingsPage): string => `/settings/${page}`;

/** The whole list, opened over a page instead of as the tab. It is no page's name, so it shows all. */
export const SETTINGS_LIST = '/settings/all';

export function isSettingsPage(name: string | undefined): name is SettingsPage {
  return name !== undefined && Object.hasOwn(SETTINGS_PAGES, name);
}
