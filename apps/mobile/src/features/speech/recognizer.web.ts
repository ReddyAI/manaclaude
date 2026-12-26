import { plainTag } from './language';
import type { Events, Problem, Running, Target } from './types';

/**
 * Web build: the browser's own speech recognition, where it has an offline one
 * (Chrome and Edge from 139 and Firefox from 160, on a computer). The others
 * send what you say to a server, so there the field has no microphone.
 */

interface Offline {
  langs: string[];
  processLocally: true;
}
interface Result {
  readonly [alternative: number]: { transcript: string } | undefined;
}
interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  /** True keeps the sound on this computer. */
  processLocally: boolean;
  start(): void;
  stop(): void;
  abort(): void;
}
interface Browser {
  new (): Recognition;
  readonly prototype: Recognition;
  available(what: Offline): Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>;
  install(what: Offline): Promise<boolean>;
}

function browser(): Browser | null {
  const has = globalThis as { SpeechRecognition?: Browser; webkitSpeechRecognition?: Browser };
  const it = has.SpeechRecognition ?? has.webkitSpeechRecognition;
  return it && 'available' in it && 'install' in it && 'processLocally' in it.prototype ? it : null;
}

const offline = (lang: string): Offline => ({ langs: [lang], processLocally: true });

/** Asks the browser nothing yet: some only half have it, and that shows on a tap. */
export const canSpeak = (): boolean => browser() !== null;

export async function prepare(): Promise<Target | Problem> {
  const it = browser();
  if (!it) return { kind: 'unsupported' };
  const wanted = plainTag(navigator.language);
  let pack: string | null = null;
  for (const lang of new Set([wanted, `${wanted.split('-')[0]}-US`, 'en-US'])) {
    const state = await it.available(offline(lang));
    if (state === 'available') return { lang };
    // It also says this of a pack that is there, until this page has asked for it once.
    if (state !== 'unavailable') pack ??= lang;
  }
  return pack ? { kind: 'pack', lang: pack } : { kind: 'unsupported' };
}

function problemOf(error: string, { lang }: Target): Problem {
  switch (error) {
    case 'not-allowed':
      return { kind: 'refused', forGood: true };
    case 'language-not-supported':
    case 'service-not-allowed':
      return { kind: 'pack', lang };
    case 'no-speech':
      return { kind: 'silence' };
    case 'audio-capture':
      return { kind: 'busy' };
    default:
      return { kind: 'failed', code: error };
  }
}

export function start(target: Target, _names: string[], on: Events): Running {
  const it = new (browser()!)();
  let over = false;
  let problem: Problem | null = null;
  it.lang = target.lang;
  it.continuous = true;
  it.interimResults = true;
  it.processLocally = true;
  it.addEventListener('start', on.start);
  it.addEventListener('result', (e) => {
    const { results } = e as Event & { results: ArrayLike<Result> };
    const all = Array.from(results, (r) => r[0]?.transcript ?? '').join(' ');
    if (all.trim()) on.words(all.replace(/\s+/g, ' ').trim());
  });
  it.addEventListener('error', (e) => {
    problem = problemOf((e as Event & { error: string }).error, target);
  });
  it.addEventListener('end', () => {
    if (!over) on.end(problem ?? { kind: 'silence' });
  });
  it.start();
  return {
    stop: () => it.stop(),
    abort: () => {
      over = true;
      it.abort();
    },
  };
}

/** Has the browser download its offline pack. */
export async function getPack(lang: string): Promise<'ready' | 'later'> {
  if (!(await browser()!.install(offline(lang)))) throw new Error('install');
  return 'ready';
}
