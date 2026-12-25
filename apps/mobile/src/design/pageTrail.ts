import { createContext, type ReactNode } from 'react';

/**
 * What stands above the title of a page opened from another one, in a wide
 * browser window. The root layout puts the breadcrumbs here, so `Screen` can
 * show them in line with the page without knowing the app's routes.
 */
export const PageTrail = createContext<ReactNode>(null);

/** The last button of every page's header, for something to do from anywhere. The root layout sets it. */
export const HeaderTool = createContext<ReactNode>(null);
