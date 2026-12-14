import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { tableKeyAction, type TableKeyAction } from './tableKeys';

/**
 * Listens for the table's keyboard shortcuts on the web (phones have no
 * keyboard to speak of). `onAction` returns true when it did something; only
 * then is the browser's own handling of the key (scrolling, find) stopped.
 */
export function useTableKeys(onAction: (action: TableKeyAction) => boolean, enabled = true): void {
  const latest = useRef(onAction);
  useEffect(() => {
    latest.current = onAction;
  });
  useEffect(() => {
    if (!enabled || Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    const listener = (e: KeyboardEvent) => {
      const action = tableKeyAction({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        target: e.target,
      });
      if (action && latest.current(action)) e.preventDefault();
    };
    const doc = document;
    doc.addEventListener('keydown', listener);
    return () => doc.removeEventListener('keydown', listener);
  }, [enabled]);
}
