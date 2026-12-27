import { useSegments } from 'expo-router';
import { useEffect } from 'react';
import { smoothness } from '../design/scrolling';
import { pageName } from './breadcrumbs';

/** Tells the frame counter which page is open. It draws nothing, so changing pages costs no more. */
export function PageName() {
  const name = pageName(useSegments() as string[]);
  useEffect(() => smoothness()?.onPage(name), [name]);
  return null;
}
