import type { AiTrouble } from '@manaclaude/shared';
import { useSyncExternalStore } from 'react';
import { tellAssistantAtWork } from '../../data/backend/client';

/** What the assistant is up to, for the bar and the pointer that stay in front of the app. */

export type AssistantPhase =
  /** Waiting for the AI, or for the screen. */
  | 'thinking'
  | 'acting'
  /** It needs an answer to go on. */
  | 'asking'
  /** You touched the screen, so the app is yours until you say go on. */
  | 'paused'
  /** The next press is one only you make: a delete, or something that leaves the app. */
  | 'yours'
  | 'done'
  /** It is over and nothing was saved: an answer, or something you called off. */
  | 'told'
  | 'stuck';

export interface PointerState {
  /** Where it was, so it starts from there when a sheet opens on top. */
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Counts the presses; each one makes it pulse. */
  presses: number;
}

export interface AssistantState {
  phase: AssistantPhase;
  /** What you asked for. */
  goal: string;
  /** What it is doing, what it asks, or how it ended. */
  line: string;
  /** Answers to tap instead of typing. */
  choices: readonly string[];
  /** The bar moves to the bottom while it presses something at the top. */
  low: boolean;
  pointer: PointerState | null;
  /** The closing message is fading away. */
  leaving: boolean;
  /** The AI could not answer, and there is a button for why. */
  trouble?: AiTrouble;
}

/** How long the closing message takes to fade away, in milliseconds. */
export const LEAVING_MS = 400;

let state: AssistantState | null = null;
const listeners = new Set<() => void>();

export const getAssistant = (): AssistantState | null => state;

export function setAssistant(next: AssistantState | null): void {
  state = next;
  for (const l of listeners) l();
}

export function patchAssistant(patch: Partial<AssistantState>): void {
  if (state) setAssistant({ ...state, ...patch });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useAssistant = (): AssistantState | null =>
  useSyncExternalStore(subscribe, getAssistant, getAssistant);

/** It has ended, and only its closing message is left. */
export const isOver = (phase: AssistantPhase): boolean =>
  phase === 'done' || phase === 'told' || phase === 'stuck';

/** It presses and types by itself right now, so a touch means "wait". */
export const isAtWork = (phase: AssistantPhase): boolean =>
  phase === 'thinking' || phase === 'acting';

// While you have the app, or press a button that is yours, a change is yours.
tellAssistantAtWork(() => (state && isAtWork(state.phase) ? state.goal : null));
