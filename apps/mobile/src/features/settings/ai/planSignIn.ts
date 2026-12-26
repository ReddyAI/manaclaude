import { requireOptionalNativeModule, type NativeModule } from 'expo';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { expectBack } from '../../lock/trip';
import { linkPlan, startPlan } from './aiApi';
import { LAST_PAGE, SIGNED_IN } from './signedIn';

/** `modules/sign-in-return`, in the Android app only. */
declare class SignInReturn extends NativeModule<{ onReturn: (e: { address: string }) => void }> {
  /** Shows `page` to a browser that comes to `path` on this device. Gives the port it waits at. */
  start(port: number, path: string, page: string): Promise<number>;
  stop(): Promise<void>;
}

/** How long the address may take to get here once you are back. The phone may have put the app to sleep. */
const WAKING = 2_500;

/**
 * Signs in to a ChatGPT plan in the browser and links it. OpenAI sends the
 * browser back to an address on the device it runs on. The Android app waits
 * there. Everywhere else, and when the browser is closed before it came back,
 * the address has to be pasted: that is what "paste" says.
 * (The web build uses planSignIn.web.ts.)
 */
export async function signInToPlan(): Promise<'linked' | 'paste'> {
  expectBack();
  const here = requireOptionalNativeModule<SignInReturn>('SignInReturn');
  if (!here) {
    await Linking.openURL((await startPlan()).url);
    return 'paste';
  }
  let hear!: (address: string) => void;
  const address = new Promise<string>((resolve) => (hear = resolve));
  const hearing = here.addListener('onReturn', (e) => hear(e.address));
  try {
    const port = await here.start(1455, '/auth/callback', LAST_PAGE).catch(() => undefined);
    const { url } = await startPlan(port);
    const closed = WebBrowser.openAuthSessionAsync(url, SIGNED_IN).then(
      () => new Promise<null>((resolve) => setTimeout(() => resolve(null), WAKING)),
    );
    // Linked as soon as the address is here, so it is done by the time you are back.
    const got = await Promise.race([address, closed]);
    if (!got) return 'paste';
    await linkPlan(got);
    return 'linked';
  } finally {
    hearing.remove();
    // Not before the plan is linked: this is also what keeps the app awake behind the browser.
    here.stop().catch(() => {});
  }
}
