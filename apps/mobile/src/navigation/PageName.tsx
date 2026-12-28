import { useSegments } from 'expo-router';
import { useEffect } from 'react';
import { noteStep } from '../data/steps';
import { smoothness } from '../design/scrolling';
import { pageName } from './breadcrumbs';

/**
 * Tells the frame counter and the steps for a crash report which page is open. It draws
 * nothing, so changing pages costs no more.
 */
export function PageName() {
  const segments = useSegments() as string[];
  const name = pageName(segments);
  const route = segments.join('/');
  useEffect(() => smoothness()?.onPage(name), [name]);
  useEffect(() => noteStep('opened', route), [route]);
  return null;
}
