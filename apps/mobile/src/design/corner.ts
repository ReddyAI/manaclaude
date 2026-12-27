import type { AppTheme } from './themes';

/**
 * How far the end of a list has to scroll up to be clear of the buttons that
 * float at the bottom right on a phone: the round one, and the smaller one above it.
 */
export const cornerRoom = ({ space, size }: Pick<AppTheme, 'space' | 'size'>): number =>
  space.lg + size.buttonLg + space.md + size.buttonMd + space.lg;
