import type { AiProvider, AiTrouble, ThinkingLevel } from '@manaclaude/shared';

export class AiDisabledError extends Error {
  constructor() {
    super('AI is turned off in Settings.');
    this.name = 'AiDisabledError';
  }
}

export class AiUnavailableError extends Error {
  constructor(
    message: string,
    /** For trouble the app has a button for. */
    readonly trouble?: AiTrouble,
  ) {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

/** It did answer, with something other than the JSON it was asked for. */
export class AiGarbledError extends AiUnavailableError {}

/** This account or sign-in may not ask at all, however often it tries. */
export class AiNotAllowedError extends AiUnavailableError {}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

/** What answers: a model, and how hard it thinks. */
export interface Brain {
  model: string;
  /** null: its service has no such setting, or none was picked for it. */
  thinking: ThinkingLevel | null;
}

export interface AiRequest {
  system: string;
  prompt: string;
  /** When set, the reply must be JSON matching this schema. */
  schema?: JsonSchema;
  /** Room for the answer itself. What the model thinks first gets its own on top. */
  maxTokens?: number;
  /**
   * The owner asked for this just now, so the model thinks as hard as they
   * picked in Settings. All other calls are short labelling work, which gets
   * the least thinking.
   */
  asked?: boolean;
  /** The same system text comes again within minutes, so the service may keep it at hand for less. */
  repeats?: boolean;
  /** Told what answered: a model may not take the level that was asked for. */
  onUsed?: (used: Brain) => void;
  /** Optional attachment. */
  image?: { data: Uint8Array<ArrayBuffer>; mediaType: string };
  pdf?: { data: Uint8Array<ArrayBuffer>; fileName: string };
}

export interface AiClient {
  provider: AiProvider;
  /** Returns the reply text (JSON text when a schema was given). */
  complete(req: AiRequest): Promise<string>;
}

export type FetchFn = typeof fetch;

export interface AiDeps {
  fetch?: FetchFn;
  /** Use this client instead of building one (tests). The aiEnabled switch still applies. */
  client?: AiClient;
  /** Override the clock for usage counting in tests. */
  today?: string;
  /** Clock for sign-ins that run out; defaults to real time. */
  now?: () => Date;
  /** Sees work through to its end even when nobody waits for the answer any more. */
  waitUntil?: (work: Promise<unknown>) => void;
}
