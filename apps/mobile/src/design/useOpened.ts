import { useState } from 'react';

/**
 * True from the first time `open` is true. A screen with several sheets
 * mounts each one when it is first needed, and keeps it so it can slide away.
 */
export function useOpened(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened;
}
