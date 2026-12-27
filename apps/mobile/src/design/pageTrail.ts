import { createContext, type ReactNode } from 'react';

/**
 * What stands above the title of a page opened from another one, in a wide
 * browser window. The root layout puts the breadcrumbs here, so `Screen` can
 * show them in line with the page without knowing the app's routes.
 */
export const PageTrail = createContext<ReactNode>(null);

/**
 * What every page has besides its own buttons. The root layout sets it. With a
 * sidebar, `header` is the last button of the header. On a phone `gear` is, and
 * `corner` floats at the bottom right.
 */
export interface PageToolSet {
  header: ReactNode;
  gear: ReactNode;
  corner: ReactNode;
}
export const PageTools = createContext<PageToolSet | null>(null);
