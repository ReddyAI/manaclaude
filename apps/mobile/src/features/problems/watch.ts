import { AppState, Platform } from 'react-native';
import { noteStep } from '../../data/steps';
import { noteExits } from './exits';
import { loadProblems, problemsSaved, reportProblem, saveSteps } from './problems';

/**
 * Notes what goes wrong outside of drawing a page: in a press, in a timer, in work
 * that nobody waited for. Such an error used to close the app; now the app goes on.
 */

type Handler = (e: unknown, fatal?: boolean) => void;
interface Engine {
  ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(handler: Handler): void };
  HermesInternal?: {
    enablePromiseRejectionTracker?(options: {
      allRejections: boolean;
      onUnhandled(id: number, e: unknown): void;
    }): void;
  };
}
const engine = globalThis as unknown as Engine;

let drawn = false;
/** The app is up. Until then there is nothing to go on with after an error. */
export function appIsUp(): void {
  drawn = true;
}

/** So long the phone gets to save a report before the app closes. */
const TO_SAVE_MS = 500;

function onThePhone(): void {
  const before = engine.ErrorUtils?.getGlobalHandler();
  engine.ErrorUtils?.setGlobalHandler((e, fatal) => {
    reportProblem('code', e);
    if (__DEV__ || !fatal) before?.(e, fatal);
    else if (!drawn)
      void Promise.race([
        problemsSaved(),
        new Promise((resolve) => setTimeout(resolve, TO_SAVE_MS)),
      ]).then(() => before?.(e, fatal));
  });
  // React Native itself says so only while you develop.
  if (!__DEV__)
    engine.HermesInternal?.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, e) => void reportProblem('promise', e),
    });
}

function inTheBrowser(): void {
  window.addEventListener('error', ({ error }) => {
    // Without one it is a picture that didn't load, or a note of the browser's own.
    if (error) reportProblem('code', error);
  });
  window.addEventListener('unhandledrejection', ({ reason }) => {
    reportProblem('promise', reason);
  });
}

/** Called once, before the first page. */
export function watchForProblems(): void {
  if (Platform.OS === 'web') inTheBrowser();
  else onThePhone();
  noteStep('started', '');
  AppState.addEventListener('change', (now) => {
    if (now === 'inactive') return;
    noteStep(now === 'active' ? 'came_back' : 'left', '');
    if (now !== 'active') saveSteps();
  });
  void loadProblems()
    .then(() => noteExits())
    .catch(() => {});
}
