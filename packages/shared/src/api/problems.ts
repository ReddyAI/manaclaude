import type { IsoDateTime } from '../model/common';

/**
 * Crash and error reports. They go to your own Worker and nowhere else, are kept
 * for 90 days, and say what broke and where, never what was in it: no amounts,
 * names or typed text. An older Worker answers 404.
 */

export const PROBLEM_DAYS = 90;

export type ProblemKind =
  /** A page couldn't be drawn. */
  | 'page'
  /** Something else in the app went wrong: a press, a timer. */
  | 'code'
  /** The same, in work that nobody waited for. */
  | 'promise'
  /** Android closed the app after an error in it. */
  | 'crash'
  /** The same, in a part that isn't Java or JavaScript. */
  | 'native_crash'
  /** Android closed the app because it stopped answering. */
  | 'not_answering'
  /** The Worker itself. */
  | 'worker';
export const PROBLEM_KINDS: readonly ProblemKind[] = [
  'page',
  'code',
  'promise',
  'crash',
  'native_crash',
  'not_answering',
  'worker',
];

/** One of the last things that happened in the app. */
export interface ProblemStep {
  /** Seconds before the trouble. */
  ago: number;
  did: 'opened' | 'pressed' | 'asked' | 'left' | 'came_back' | 'started';
  /** A page by its route, a button by its test id without what it stands for, a request by its path. */
  what: string;
  /** What a request was answered with; 0 when there was no answer. */
  status?: number;
}

export interface ProblemReport {
  /** Made by the app, so one that is sent twice counts once. */
  id: string;
  kind: ProblemKind;
  at: IsoDateTime;
  /** The error's own name, such as TypeError. */
  name: string;
  /** Only when it is one of the sentences that can't hold anything of yours (`safeMessage`). */
  message: string | null;
  /** Where in the code, the innermost first (`placesOf`). */
  places: string[];
  /** The parts of the page around it, the innermost first. */
  parts: string[];
  /** The page that was open, by its route. */
  page: string;
  /** How often it happened while the report waited. */
  times: number;
  app: { version: string; commit: string };
  /** "Android 16" or a browser's name. */
  os: string;
  steps: ProblemStep[];
}

/** One in the list. */
export interface ProblemLine extends Pick<
  ProblemReport,
  'kind' | 'at' | 'name' | 'message' | 'page' | 'times'
> {
  number: number;
  lastAt: IsoDateTime;
}

/** GET /v1/problems, the newest first */
export interface ProblemsResponse {
  problems: ProblemLine[];
}

/** GET /v1/problems/:number */
export interface Problem extends ProblemLine, Pick<ProblemReport, 'places' | 'parts' | 'steps'> {
  /** null for the Worker's own. */
  app: ProblemReport['app'] | null;
  os: string | null;
  /** The commit the Worker ran, for its own. */
  worker: string | null;
}

/** POST /v1/problems */
export interface ProblemSaved {
  number: number;
}

export const PROBLEM_LIMITS = { steps: 200, places: 30, parts: 15, times: 9999 } as const;

/**
 * What may stand in each of these. The app makes nothing else, and the Worker takes nothing else.
 * A part of an address or a test id that stands for one thing of yours is a "*".
 */
export const PROBLEM_SHAPES = {
  name: /^[A-Za-z_$][\w$. ]{0,79}$/,
  place: /^[\w$.<>()[\]:*/ -]{1,200}$/,
  page: /^[a-z()[\]/_+-]{0,80}$/i,
  // Without a digit, but for the "v1" of an address: a PIN or an amount can't be in it.
  what: /^(?:(?:GET|POST|PUT|PATCH|DELETE) (?:\/(?:v\d|[a-z_-]{1,40}|\*)?){1,12}|[a-z()[\]/_+*-]{0,120})$/i,
  version: /^[\w. ()-]{0,40}$/,
} as const;

/** What the engines and React say themselves. All they quote is a name from the code. */
const SAFE: readonly RegExp[] = [
  /^Cannot (?:read|set) propert(?:y|ies) '[\w$]+' of (?:undefined|null)$/,
  /^Cannot (?:read|set) properties of (?:undefined|null) \((?:reading|setting) '[\w$]+'\)$/,
  /^Property '[\w$]+' doesn't exist$/,
  /^[\w$.]+ is not (?:defined|iterable|a function|a constructor|an object)(?: \(it is (?:undefined|null|a string|a number|an object)\))?$/,
  /^(?:undefined|null|object|iterator method) is not (?:a function|iterable)(?: \([^"'0-9]{0,60}\))?$/,
  /^Cannot access '[\w$]+' before initialization$/,
  /^Assignment to constant variable\.$/,
  /^Invalid (?:array length|time value|count value)$/,
  /^Maximum call stack size exceeded(?: \(native stack depth\))?$/,
  /^Maximum update depth exceeded\.[\w ,.'-]{0,300}$/,
  /^Rendered (?:more|fewer) hooks than (?:during the previous render|expected)\.[\w ,.'-]{0,200}$/,
  /^Too many re-renders\.[\w ,.'-]{0,200}$/,
  /^Objects are not valid as a React child$/,
  /^Element type is invalid$/,
  /^Minified React error #\d+$/,
  /^Network (?:request failed|connection lost\.)$/,
  /^D1_\w+: [\w .:()-]{1,200}$/,
  /^Too many (?:SQL queries|subrequests)[\w ]{0,60}\.?$/,
  // The app's own errors that came from the Worker, by their status and code.
  /^HTTP \d{3} [a-z_]{1,40}$/,
];

/**
 * An error's sentence, if it is one that can't hold anything of yours: a name, an
 * amount or what was typed could be in any other. null when it has to be left out.
 */
export function safeMessage(message: unknown): string | null {
  if (typeof message !== 'string') return null;
  const first = message
    .split('\n')[0]!
    .trim()
    // React goes on about what was in it.
    .replace(/^(Objects are not valid as a React child|Element type is invalid)\b.*$/, '$1')
    .replace(/^(Minified React error #\d+);.*$/, '$1');
  return SAFE.some((s) => s.test(first)) ? first : null;
}

/** A name of an error, or "Error" for something that isn't one. */
export function errorName(e: unknown): string {
  const name = e instanceof Error || (typeof e === 'object' && e !== null) ? nameIn(e) : null;
  return name && PROBLEM_SHAPES.name.test(name) ? name : 'Error';
}
const nameIn = (e: object): string | null =>
  'name' in e && typeof e.name === 'string' ? e.name : null;

const FRAME = /^\s*(?:at|in) (?:async )?(?:([^()]*?) ?\((?:address at )?([^()]*)\)|(\S+))\s*$/;
const SAFARI = /^([^@\s]*)@(\S+)$/;

/** "https://…/index-1a2b.js:10:20" as "index-1a2b.js:10:20": which server it came from is nobody's business. */
const fileOf = (at: string): string =>
  at
    .replace(/[?#].*?(?=(?::\d+){0,2}$)/, '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[^\w.:[\]-]/g, '');

/**
 * Where in the code it happened, from an error's stack or React's list of the parts
 * around it. The sentence at the top of a stack is not in it.
 */
export function placesOf(stack: unknown, most: number = PROBLEM_LIMITS.places): string[] {
  if (typeof stack !== 'string') return [];
  const places: string[] = [];
  for (const line of stack.split('\n')) {
    if (places.length === most) break;
    const v8 = FRAME.exec(line);
    const safari = v8 ? null : SAFARI.exec(line);
    if (!v8 && !safari) continue;
    const name = (v8 ? (v8[1] ?? '') : safari![1]!).replace(/[^\w$.<>[\] ]/g, '').slice(0, 80);
    const alone = v8?.[3];
    const file = fileOf(v8 ? (v8[2] ?? alone ?? '') : safari![2]!).slice(0, 100);
    const place = [name, file && (name ? `(${file})` : file)].filter(Boolean).join(' ');
    if (PROBLEM_SHAPES.place.test(place)) places.push(place);
  }
  return places;
}

/** The stack of an error without the sentence it starts with, which may run over several lines. */
export function stackOf(e: unknown): string {
  if (!(e instanceof Error) || typeof e.stack !== 'string') return '';
  const { stack, message } = e;
  const at = message ? stack.indexOf(message) : -1;
  return at < 0 ? stack : stack.slice(at + message.length);
}

/** An address of the API without what it is about: "/v1/transactions/*". */
export function safePath(path: string): string {
  return path
    .split(/[?#]/)[0]!
    .split('/')
    .map((part) =>
      /^(?:[a-z]+(?:-[a-z]+)*|v\d|enable_banking|trade_republic|)$/.test(part) ? part : '*',
    )
    .join('/')
    .slice(0, 100);
}
