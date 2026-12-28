import {
  BY_HEADER,
  RECORD_HEADER,
  safePath,
  SAID_HEADER,
  type AiTrouble,
} from '@manaclaude/shared';
import { countKept } from '../kept';
import { noteStep } from '../steps';
import {
  bearer,
  getBackendConfig,
  leaveBackend,
  setDeviceToken,
  subscribeBackendConfig,
} from './config';
import { getBackendStatus, setBackendStatus } from './status';

/**
 * The app's calls to the Worker's /v1 API. Every request carries the bearer
 * token, or this device's own one with two-step sign-in. Errors come back as
 * BackendError with a message written for a person ("The backend can't be
 * reached", "The API token is wrong"), never a stack.
 */

export class BackendError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /**
     * For a 429: how long the Worker asked the app to wait, from its
     * Retry-After header (whole seconds, 0 allowed). Undefined when the
     * header is missing or not a whole number (an older Worker).
     */
    public retryAfterMs?: number,
    /** For a 503 `ai_unavailable`: what there is a button for. */
    public trouble?: AiTrouble,
  ) {
    super(message);
    this.name = 'BackendError';
  }

  /** No answer from the Worker: it never got the request (offline, wrong URL, DNS), or took too long. */
  get offline(): boolean {
    return this.status === 0 && this.code !== 'superseded';
  }

  /** The app stopped waiting. The Worker may still have done what was asked. */
  get late(): boolean {
    return this.code === 'late';
  }

  /**
   * The backend address or token changed (or the token was forgotten) while
   * this request was on its way. Its answer belongs to the old backend and
   * was thrown away.
   */
  get superseded(): boolean {
    return this.code === 'superseded';
  }
}

/** True for a request dropped because the backend settings changed under it. */
export function isSuperseded(e: unknown): boolean {
  return e instanceof BackendError && e.superseded;
}

export function supersededError(): BackendError {
  return new BackendError(
    0,
    'superseded',
    'The backend settings changed while this was loading, so its answer was ignored. Try again.',
  );
}

// Requests made with the saved URL and token, still waiting for an answer.
// When the saved backend changes they are aborted; any answer that arrives
// anyway is dropped in api() below.
const pending = new Set<AbortController>();
let watchedScope: string | null = null;
let watching = false;

function watchConfig(): void {
  if (watching) return;
  watching = true;
  watchedScope = getBackendConfig().scope;
  subscribeBackendConfig(() => {
    const scope = getBackendConfig().scope;
    if (scope === watchedScope) return;
    watchedScope = scope;
    for (const c of [...pending]) c.abort();
    pending.clear();
  });
}

const TIMEOUT_MS = 30_000;

/** Replaced in tests. */
export const http = {
  fetch: (input: string, init?: RequestInit): Promise<Response> => fetch(input, init),
};

/** Retry-After as whole seconds, in ms; anything else is ignored. */
export function retryAfterMs(header: string | null | undefined): number | undefined {
  const v = header?.trim();
  if (!v || !/^\d+$/.test(v)) return undefined;
  return Number(v) * 1000;
}

const CODE_NEEDED =
  'Two-step sign-in is on, so this device needs a code. Type one in Settings, Backend.';

function message(status: number, code: string, fallback: string): string {
  if (status === 401) return 'The API token is wrong. Check it in Settings, Backend.';
  if (code === 'code_needed') return CODE_NEEDED;
  if (status === 503 && code === 'not_configured') return fallback;
  if (status === 404 && code === 'not_found' && !fallback) return 'Not found.';
  return fallback || `The backend answered with an error (HTTP ${status}).`;
}

/** Calls that keep nothing, though they aren't a GET. A change of the settings counts where it is made. */
const KEEPS_NOTHING =
  /^\/v1\/(assistant\/step|ai\/(ask|try|plan\/start)|fx\/refresh|two-step\/setup|link\/(plaid\/link-token|sophtron\/institutions)|settings$|problems$)|\/preview$/;

/** The sentence the app's assistant is carrying out right now, or null when it isn't pressing anything. */
let assistantAtWork: () => string | null = () => null;
export function tellAssistantAtWork(read: () => string | null): void {
  assistantAtWork = read;
}

/** The backends (by scope) that keep a record of changes. A browser may send no unknown header to an older one. */
const keepsRecord = new Set<string>();

/** For the record of changes: that the assistant makes this one, and what it was told. */
function byAssistant(method: string, scope: string): Record<string, string> {
  if (method === 'GET' || !keepsRecord.has(scope)) return {};
  const said = assistantAtWork();
  if (said === null) return {};
  // By whole characters: half an emoji can't be encoded.
  const start = Array.from(said).slice(0, 300).join('');
  return { [BY_HEADER]: 'assistant', [SAID_HEADER]: encodeURIComponent(start) };
}

/** A step for a crash report, but for the requests that carry one. */
function asked(method: string, path: string, status: number): void {
  if (!path.startsWith('/v1/problems')) noteStep('asked', `${method} ${safePath(path)}`, status);
}

interface ApiOptions {
  timeoutMs?: number;
  url?: string;
  token?: string;
  acceptStatus?: number[];
}

export function api<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: ApiOptions = {},
): Promise<T> {
  const answer = call<T>(method, path, body, opts);
  return method === 'GET' || KEEPS_NOTHING.test(path) ? answer : countKept(answer);
}

async function call<T>(method: string, path: string, body: unknown, opts: ApiOptions): Promise<T> {
  watchConfig();
  const cfg = getBackendConfig();
  const base = (opts.url ?? cfg.url).replace(/\/+$/, '');
  const token = opts.token ?? bearer(cfg);
  if (!base || !token)
    throw new BackendError(0, 'not_set', 'Set the backend URL and API token in Settings, Backend.');
  // A call that names its own URL and token (the check before saving in
  // Settings) is not tied to the saved backend.
  const scoped = opts.url === undefined && opts.token === undefined;
  const stale = () => scoped && getBackendConfig().scope !== cfg.scope;
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    ...(scoped ? byAssistant(method, cfg.scope) : {}),
  };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  let late = false;
  const timer = controller
    ? setTimeout(() => {
        late = true;
        controller.abort();
      }, opts.timeoutMs ?? TIMEOUT_MS)
    : null;
  if (scoped && controller) pending.add(controller);
  let res: Response;
  let text: string;
  try {
    res = await http.fetch(`${base}${path}`, {
      method,
      headers,
      body: payload,
      signal: controller?.signal,
    });
    text = await res.text().catch(() => '');
  } catch {
    asked(method, path, 0);
    if (stale()) throw supersededError();
    if (late)
      throw new BackendError(
        0,
        'late',
        "The backend didn't answer in time. Check your connection and try again.",
      );
    throw new BackendError(
      0,
      'offline',
      "The backend can't be reached. Check your connection and the URL in Settings, Backend.",
    );
  } finally {
    if (timer) clearTimeout(timer);
    if (controller) pending.delete(controller);
  }
  asked(method, path, res.status);
  if (stale()) throw supersededError();
  if (scoped && res.headers?.get?.(RECORD_HEADER)) keepsRecord.add(cfg.scope);
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (scoped && res.ok && getBackendStatus().needsCode)
    setBackendStatus({ needsCode: false, error: null });
  if (!res.ok && !opts.acceptStatus?.includes(res.status)) {
    const err = (parsed ?? {}) as { error?: string; message?: string; trouble?: AiTrouble };
    // Said once: the page where you type it takes the strip away, and a later request leaves it.
    if (scoped && err.error === 'code_needed' && !getBackendStatus().needsCode)
      setBackendStatus({ needsCode: true, error: CODE_NEEDED });
    if (scoped && res.status === 401 && cfg.deviceToken) {
      if (err.error === 'signed_out') {
        await leaveBackend();
        throw supersededError();
      }
      // Two-step sign-in was turned off elsewhere, so the API token does again.
      if (getBackendConfig().deviceToken === cfg.deviceToken) await setDeviceToken(null);
      return call(method, path, body, opts);
    }
    throw new BackendError(
      res.status,
      err.error ?? 'error',
      message(res.status, err.error ?? '', err.message ?? ''),
      res.status === 429 ? retryAfterMs(res.headers?.get?.('retry-after')) : undefined,
      err.trouble,
    );
  }
  return parsed as T;
}

/** Turns any error into one plain sentence for the screen. */
export function errorText(e: unknown): string {
  if (e instanceof BackendError) return e.message;
  return 'Something went wrong. Try again.';
}

/**
 * GET an image from the Worker (for example GET /v1/receipts/:id/image) and
 * return it as a data: URI, held in memory only. Nothing is written to disk
 * and the browser is told not to keep a copy, so the picture is gone once the
 * screen that holds the string is closed. Tied to the saved backend like
 * api(): an answer that arrives after the backend changed is dropped.
 */
export async function fetchImageData(
  path: string,
  opts: { timeoutMs?: number } = {},
): Promise<string> {
  watchConfig();
  const cfg = getBackendConfig();
  const base = cfg.url.replace(/\/+$/, '');
  if (!base || !bearer(cfg))
    throw new BackendError(0, 'not_set', 'Set the backend URL and API token in Settings, Backend.');
  const stale = () => getBackendConfig().scope !== cfg.scope;
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  const timer = controller
    ? setTimeout(() => controller.abort(), opts.timeoutMs ?? TIMEOUT_MS)
    : null;
  if (controller) pending.add(controller);
  let res: Response;
  let bytes: ArrayBuffer | null = null;
  let text = '';
  try {
    res = await http.fetch(`${base}${path}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${bearer(cfg)}` },
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (res.ok) bytes = await res.arrayBuffer();
    else text = await res.text().catch(() => '');
  } catch {
    asked('GET', path, 0);
    if (stale()) throw supersededError();
    throw new BackendError(
      0,
      'offline',
      "The backend can't be reached. Check your connection and the URL in Settings, Backend.",
    );
  } finally {
    if (timer) clearTimeout(timer);
    if (controller) pending.delete(controller);
  }
  asked('GET', path, res.status);
  if (stale()) throw supersededError();
  if (!res.ok || !bytes) {
    let err: { error?: string; message?: string } = {};
    try {
      err = (text ? JSON.parse(text) : {}) as typeof err;
    } catch {
      err = {};
    }
    throw new BackendError(
      res.status,
      err.error ?? 'error',
      message(res.status, err.error ?? '', err.message ?? ''),
    );
  }
  const type = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0]!.trim();
  return `data:${type};base64,${toBase64(new Uint8Array(bytes))}`;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 without btoa, so it works the same in Hermes, browsers and tests. */
export function toBase64(bytes: Uint8Array): string {
  const out: string[] = [];
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out.push(B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!);
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i]! << 16;
    out.push(`${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}==`);
  } else if (rest === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out.push(`${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}${B64[(n >> 6) & 63]!}=`);
  }
  return out.join('');
}
