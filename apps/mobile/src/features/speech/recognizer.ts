import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import type {
  ExpoSpeechRecognitionErrorEvent,
  ExpoSpeechRecognitionModule,
  ExpoSpeechRecognitionOptions,
} from 'expo-speech-recognition';
import { pickLanguage, plainTag } from './language';
import type { Events, Problem, Running, Target } from './types';

/**
 * The phone's own speech recognition, with its offline pack and nothing else:
 * no sound and no words leave the phone. (The web build uses recognizer.web.ts.)
 */

type Phone = typeof ExpoSpeechRecognitionModule;
const phone = () => requireOptionalNativeModule<Phone>('ExpoSpeechRecognition');

/** False only where the app was built without it. What the phone itself can do is found out on a tap. */
export const canSpeak = (): boolean => phone() !== null;

/**
 * Two ways to listen, since phones differ in which one works. In the first the
 * app records and passes the sound on, so there is no beep and a pause doesn't
 * end it. In the second the phone's recognizer does all of it.
 */
type Way = 'passed on' | 'by itself';
const OTHER: Record<Way, Way> = { 'passed on': 'by itself', 'by itself': 'passed on' };

/** Holds the way that has given words on this phone. */
const WAY_KEY = 'mana.speech.way';
let proven: Way | null = null;
let next: Way = 'passed on';
/** How often nothing was heard while no way was known to work. */
let silences = 0;
/** Louder than a room where nobody speaks, on Android's scale from -2 to 10. */
const LOUD = 3;

function worked(way: Way): void {
  if (proven === way) return;
  proven = way;
  next = way;
  AsyncStorage.setItem(WAY_KEY, way).catch(() => {});
}

/** Google's recognizers, for a phone that names none of them as its own offline one. */
const SERVICES = [
  'com.google.android.as',
  'com.google.android.tts',
  'com.google.android.googlequicksearchbox',
];
/** How long a recognizer may take to say which languages it has. */
const ANSWER = 2_000;
/** How long it may hold on to the microphone after it was told to stop. */
const LET_GO = 1_000;
/** After this long without a sign of life, listening is tried the other way. */
const SIGN_OF_LIFE = 4_000;

/** Null when it takes longer than that, or fails. */
async function within<T>(ms: number, answer: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([answer.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The languages a recognizer has here, and the ones it can get. Null when it doesn't say. */
async function languages(p: Phone, service?: string) {
  const which = service ? { androidRecognitionServicePackage: service } : {};
  const said = await within(ANSWER, p.getSupportedLocales(which));
  return said && said.locales.length + said.installedLocales.length > 0 ? said : null;
}

type Has = Awaited<ReturnType<typeof languages>>;
/** "tts 0 of 45": how many languages it has here, out of all it knows. */
const count = (who: string, has: Has) =>
  `${who} ${has ? `${has.installedLocales.length} of ${has.locales.length}` : 'silent'}`;

let found: Target | null = null;

async function find(p: Phone): Promise<Target | Problem> {
  const wanted = plainTag(Intl.DateTimeFormat().resolvedOptions().locale);
  // True from Android 13 on. Older ones can't promise to stay offline.
  if (!p.supportsRecording()) return { kind: 'unsupported', why: 'it needs Android 13' };
  if (p.supportsOnDeviceRecognition()) {
    const has = await languages(p);
    if (!has) return { lang: wanted };
    const here = pickLanguage(wanted, has.installedLocales);
    if (here) return (found = { lang: here });
    const offered = pickLanguage(wanted, has.locales);
    if (offered) return { kind: 'pack', lang: offered };
    return { kind: 'unsupported', why: count('own', has) };
  }
  const services = p.getSpeechRecognitionServices();
  const counts: string[] = [];
  for (const service of SERVICES.filter((s) => services.includes(s))) {
    const has = await languages(p, service);
    // Only one that says it has the pack: another could turn to the internet.
    const here = pickLanguage(wanted, has?.installedLocales ?? []);
    if (here) return (found = { lang: here, service });
    counts.push(count(service.split('.').at(-1)!, has));
  }
  return { kind: 'unsupported', why: counts.join(', ') || `none in ${services.length}` };
}

/** Asks for the microphone when that is new, and finds the language to listen in. */
export async function prepare(): Promise<Target | Problem> {
  const p = phone();
  if (!p) return { kind: 'unsupported' };
  let may = await p.getPermissionsAsync();
  if (!may.granted) may = await p.requestPermissionsAsync();
  if (!may.granted) return { kind: 'refused', forGood: !may.canAskAgain };
  if (!proven) {
    const way = await AsyncStorage.getItem(WAY_KEY).catch(() => null);
    if (way === 'passed on' || way === 'by itself') proven = next = way;
  }
  return found ?? find(p);
}

/** Asked for in nearly every request, so the dollar sign and "add" have a better chance to be heard. */
export const MONEY_WORDS = ['add $12', 'add $45', 'spent $20', 'dollars', 'rupees', 'spent'];

const options = (
  way: Way,
  { lang, service }: Target,
  names: string[],
): ExpoSpeechRecognitionOptions => ({
  lang,
  interimResults: true,
  maxAlternatives: 1,
  volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
  ...(service
    ? {
        androidRecognitionServicePackage: service,
        androidIntentOptions: { EXTRA_PREFER_OFFLINE: true },
      }
    : { requiresOnDeviceRecognition: true }),
  ...(way === 'passed on' && {
    continuous: true,
    addsPunctuation: true,
    androidAudioFocus: true,
    contextualStrings: service ? undefined : [...MONEY_WORDS, ...names],
  }),
});

function problemOf(
  { error, code }: ExpoSpeechRecognitionErrorEvent,
  { lang, service }: Target,
): Problem {
  switch (error) {
    case 'not-allowed':
      return { kind: 'refused', forGood: false };
    case 'language-not-supported':
      // Only the phone's own recognizer can be told to download one.
      return service ? { kind: 'unsupported', why: `${service} ${code}` } : { kind: 'pack', lang };
    case 'no-speech':
    case 'speech-timeout':
      return { kind: 'silence' };
    case 'busy':
    case 'too-many-requests':
      return { kind: 'busy' };
    default:
      return { kind: 'failed', code: code === undefined ? error : `${error} ${code}` };
  }
}

/** Resolves when the recognizer has let go of the microphone. Its last events must not reach the next one. */
let free: Promise<void> = Promise.resolve();

/** `names` are words of yours to expect: shops, accounts, people. */
export function start(target: Target, names: string[], on: Events): Running {
  const p = phone()!;
  let way = next;
  let open = false;
  let over = false;
  let stopped = false;
  let heard = false;
  let loud = false;

  /** It may be the way and not you: a voice but no words, or nothing at all for the second time. */
  const doubt = () => {
    if (!heard && !proven && (loud || ++silences % 2 === 0)) next = OTHER[way];
  };

  const listen = (last: boolean) => {
    if (over) return;
    open = true;
    const said: string[] = [];
    let part = '';
    let problem: Problem | null = null;
    let letGo!: () => void;
    free = new Promise((resolve) => (letGo = resolve));
    const hung = setTimeout(() => {
      problem = { kind: 'failed', code: 'no answer' };
      p.abort();
    }, SIGN_OF_LIFE);
    const alive = () => clearTimeout(hung);
    const ended = () => {
      alive();
      open = false;
      for (const l of listeners) l.remove();
      letGo();
      if (over) return;
      const failed = problem?.kind === 'failed' || problem?.kind === 'busy';
      if (!heard && failed && !last) {
        way = OTHER[way];
        listen(true);
        return;
      }
      over = true;
      doubt();
      if (problem?.kind === 'pack') found = null;
      on.end(heard ? null : (problem ?? { kind: 'silence' }));
    };

    const listeners = [
      p.addListener('start', () => {
        alive();
        on.start();
      }),
      p.addListener('volumechange', ({ value }) => {
        loud ||= value > LOUD;
        on.volume(Math.max(0, Math.min(1, value / 10)));
      }),
      p.addListener('result', ({ isFinal, results }) => {
        alive();
        const text = results[0]?.transcript ?? '';
        if (isFinal) {
          // Some give an empty last result after good ones.
          said.push(text || part);
          part = '';
        } else part = text;
        const all = [...said, part].join(' ').replace(/\s+/g, ' ').trim();
        if (!all) return;
        heard = true;
        worked(way);
        on.words(all);
      }),
      p.addListener('error', (e) => {
        if (e.error !== 'aborted') problem = problemOf(e, target);
      }),
      p.addListener('end', ended),
    ];
    try {
      p.start(options(way, target, names));
    } catch (e) {
      problem = { kind: 'failed', code: e instanceof Error ? e.message : String(e) };
      ended();
    }
  };

  void within(LET_GO, free).then(() => listen(false));
  return {
    stop: () => {
      stopped = true;
      p.stop();
    },
    abort: () => {
      // It was given its time for the last words, and didn't answer.
      if (stopped && !over) doubt();
      over = true;
      if (open) p.abort();
    },
  };
}

/** Has the phone download its offline pack. "later" when it does that in its own time, or asks you first. */
export async function getPack(lang: string): Promise<'ready' | 'later'> {
  // Its list of packs can be wrong or late. From here on, listening itself shows whether it has this one.
  found = { lang };
  const { status } = await phone()!.androidTriggerOfflineModelDownload({ locale: lang });
  return status === 'download_success' ? 'ready' : 'later';
}
