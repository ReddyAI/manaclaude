import { createContext } from 'react';

/** The tab a page is, by its file under src/app/(tabs)/, or null for a page opened over the tabs. */
export const OnTab = createContext<string | null>(null);

/**
 * The tab Settings was opened from on a phone, so that Back returns to it. The
 * router itself would always go to Home.
 */
let from = 'index';

export const cameFrom = (): string => from;

export function comeFrom(tab: string): void {
  from = tab;
}
