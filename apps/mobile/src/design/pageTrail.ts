import { createContext, type ReactNode } from 'react';

/**
 * What stands above the title of a page opened from another one, in a wide
 * browser window. The root layout puts the breadcrumbs here, so `Screen` can
 * show them in line with the page without knowing the app's routes.
 */
export const PageTrail = createContext<ReactNode>(null);
