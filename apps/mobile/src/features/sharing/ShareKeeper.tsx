import { useEffect } from 'react';
import { subscribeBackendStatus } from '../../data/backend/status';
import { subscribeSettings } from '../../data/settingsStore';
import { subscribeFinance } from '../../data/store';
import { keepSharing } from './keeper';

/** Long enough for a burst of changes to end, and for the screen to draw first. */
const SETTLE_MS = 700;

/** Shows nothing: looks after shared costs (keeper.ts) whenever the data or a choice changes. */
export function ShareKeeper() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        // What it did changes the data, which asks for the next step.
        keepSharing();
      }, SETTLE_MS);
    };
    soon();
    const stops = [subscribeFinance(soon), subscribeSettings(soon), subscribeBackendStatus(soon)];
    return () => {
      if (timer) clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, []);
  return null;
}
