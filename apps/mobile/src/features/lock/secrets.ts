import { useEffect } from 'react';
import { copyText } from '../assistants/copy';
import { lockPhone } from './phone';

/** For what only the owner may see: gift card PINs and recovery codes. */

/** How long something secret stays on the clipboard, in ms. */
const ON_CLIPBOARD = 60_000;

let showing = 0;

function hide(on: boolean): void {
  lockPhone()
    ?.hideFromPictures(on)
    .catch(() => {});
}

/** While `on`, Android takes no screenshot and no recording of the app. */
export function useNoPictures(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    showing += 1;
    if (showing === 1) hide(true);
    return () => {
      showing -= 1;
      if (showing === 0) hide(false);
    };
  }, [on]);
}

/** Copies it marked as sensitive, and takes it off the clipboard after a minute. */
export async function copySecret(text: string): Promise<boolean> {
  const copied = await copyText(text, { sensitive: true });
  if (copied)
    await lockPhone()
      ?.clearClipboard(ON_CLIPBOARD)
      .catch(() => {});
  return copied;
}
