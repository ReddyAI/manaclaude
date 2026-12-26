import { startTransition, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { whenStill } from '../design/scrolling';
import { getSettings, HeldSettings, subscribeSettings } from './settingsStore';
import { getFinance, HeldFinance, subscribeFinance } from './store';

/** How long nothing has to change before a screen out of sight catches up. */
const CALM_MS = 600;

/**
 * Keeps a screen still while it is out of sight. Every tab stays loaded, so one
 * tap on "Reviewed" would otherwise redraw all of them before the next frame.
 * The screen in front follows the data at once. The others catch up when
 * nothing has changed or scrolled for a moment, a little at a time so taps still
 * go first, or in the same frame they are opened.
 */
export function HoldWhileHidden({ shown, children }: { shown: boolean; children: ReactNode }) {
  const finance = useSyncExternalStore(subscribeFinance, getFinance, getFinance);
  const settings = useSyncExternalStore(subscribeSettings, getSettings, getSettings);
  const [held, setHeld] = useState({ finance, settings });
  const behind = held.finance !== finance || held.settings !== settings;
  // In front, the copy is renewed in the same render, so it is current the moment the screen hides.
  if (shown && behind) setHeld({ finance, settings });
  useEffect(() => {
    if (shown || !behind) return undefined;
    return whenStill(() => startTransition(() => setHeld({ finance, settings })), CALM_MS);
  }, [shown, behind, finance, settings]);
  return (
    <HeldFinance value={shown ? finance : held.finance}>
      <HeldSettings value={shown ? settings : held.settings}>{children}</HeldSettings>
    </HeldFinance>
  );
}
