import type { ViewInstance } from 'react-native';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';

/**
 * What can be pressed or typed into right now, for the assistant that works
 * the app in front of you (features/assistant). Every control leaves a way to
 * ask what it says and what it does. Nothing is worked out until it asks.
 */

/** A node of the page: an element in a browser, React Native's own node on a phone. */
export interface PageNode {
  nodeType?: number;
  tagName?: string;
  /** In tests, where a node has no `childNodes`. */
  type?: unknown;
  childNodes?: ArrayLike<PageNode>;
  children?: ArrayLike<PageNode | string>;
  parentNode?: PageNode | null;
  /** In tests, where a node has no `parentNode`. */
  parent?: PageNode | null;
  textContent?: string | null;
  getAttribute?: (name: string) => string | null;
  getBoundingClientRect?: () => { x: number; y: number; width: number; height: number };
  /** Only a scroll view has this one, with the ones under it. */
  getScrollResponder?: unknown;
  scrollTo?: (to: { x?: number; y?: number; animated?: boolean }) => void;
  scrollTop?: number;
  scrollLeft?: number;
  scrollHeight?: number;
  scrollWidth?: number;
}

export interface Control {
  kind: 'button' | 'switch' | 'option' | 'field' | 'date';
  /** Its testID. */
  id?: string;
  /** What a screen reader says; the text inside it when there is none. */
  label?: string;
  /** What a field holds, or HIDDEN_VALUE. */
  value?: string;
  /** A switch that is on, an option that is chosen. */
  on?: boolean;
  disabled?: boolean;
  /** Still at work, such as a button that is saving. */
  busy?: boolean;
  /** Pressing it keeps what is on the page: Save, Add. */
  saves?: boolean;
  /** For the person alone to press: it deletes something, or sends something out of the app. */
  yours?: boolean;
  press?: () => void;
  /** Puts this text in place of what a field holds. */
  type?: (text: string) => void;
  /** The keys inside it that write this text, by their labels, for a number pad. */
  keys?: (text: string) => string[];
  /** What happens when a field is left, and when Enter is pressed in it. */
  leave?: () => void;
  submit?: () => void;
}

/** Stands for what a field holds when that is a password or a code. */
export const HIDDEN_VALUE = '(hidden)';

const controls = new Map<PageNode, () => Control>();

/** The control a node of the page is, if it is one. */
export const controlAt = (node: PageNode): Control | undefined => controls.get(node)?.();

/** Registers a control for as long as it is mounted. `describe` always answers with the newest props. */
export function useReach(ref: RefObject<unknown>, describe: () => Control): void {
  const latest = useRef(describe);
  useEffect(() => {
    latest.current = describe;
  });
  useEffect(() => {
    const node = ref.current as PageNode | null;
    if (!node) return undefined;
    controls.set(node, () => latest.current());
    return () => {
      controls.delete(node);
    };
  }, [ref]);
}

/**
 * Why the assistant passes by what is inside a node, neither reading nor
 * pressing it: keys and logins are private, and some things are only drawn.
 */
export type PassedBy = 'private' | 'drawn';

const passed = new Map<PageNode, PassedBy>();

export const passedBy = (node: PageNode): PassedBy | undefined => passed.get(node);

export function usePassedBy(ref: RefObject<unknown>, why: PassedBy): void {
  useEffect(() => {
    const node = ref.current as PageNode | null;
    if (!node) return undefined;
    passed.set(node, why);
    return () => {
      passed.delete(node);
    };
  }, [ref, why]);
}

// ---------------------------------------------------------------------------
// What is in front: the newest open sheet, else the page
// ---------------------------------------------------------------------------

export interface Layer {
  id: number;
  title: string;
  node: () => PageNode | null;
  /** Closes a sheet. */
  close?: () => void;
}

/** The id of the layer the pages are on. */
export const PAGE_LAYER = 0;

let ids = PAGE_LAYER;
let sheets: readonly Layer[] = [];
/** The pages that could be in front, the one that is last. */
let screens: readonly Layer[] = [];
/** Every page and sheet there is, the tabs out of sight and a sheet sliding away too. */
const loadedPages = new Set<RefObject<unknown>>();
const loadedSheets = new Set<RefObject<unknown>>();
let app: PageNode | null = null;
const listeners = new Set<() => void>();

const changed = () => {
  for (const l of listeners) l();
};

function put(list: 'sheets' | 'screens', layer: Layer): () => void {
  if (list === 'sheets') sheets = [...sheets, layer];
  else screens = [...screens, layer];
  changed();
  return () => {
    if (list === 'sheets') sheets = sheets.filter((l) => l !== layer);
    else screens = screens.filter((l) => l !== layer);
    changed();
  };
}

function useLayer(
  list: 'sheets' | 'screens',
  open: boolean,
  ref: RefObject<unknown>,
  title: string,
  close?: () => void,
): number {
  const [id] = useState(() => (ids += 1));
  const latest = useRef({ title, close });
  useEffect(() => {
    latest.current = { title, close };
  });
  useEffect(() => {
    if (!open) return undefined;
    return put(list, {
      id,
      get title() {
        return latest.current.title;
      },
      node: () => ref.current as PageNode | null,
      close: list === 'sheets' ? () => latest.current.close?.() : undefined,
    });
  }, [list, open, id, ref]);
  return id;
}

function useLoaded(list: Set<RefObject<unknown>>, ref: RefObject<unknown>): void {
  useEffect(() => {
    list.add(ref);
    return () => {
      list.delete(ref);
    };
  }, [list, ref]);
}

/** A sheet is in front of everything opened before it. Returns its layer's id. */
export function useSheetLayer(
  open: boolean,
  ref: RefObject<unknown>,
  title: string,
  close: () => void,
): number {
  useLoaded(loadedSheets, ref);
  return useLayer('sheets', open, ref, title, close);
}

/** False for a tab that is not the one in front. */
export const ScreenShown = createContext(true);

/** Scrolls the page until something on it can be seen. Null where the page doesn't scroll as a whole. */
export const ScrollToView = createContext<((view: ViewInstance) => void) | null>(null);

/** The page in front is the last one opened that is shown. */
export function useScreenLayer(ref: RefObject<unknown>, title: string): void {
  useLoaded(loadedPages, ref);
  useLayer('screens', useContext(ScreenShown), ref, title);
}

/** The view that holds every page and the bar or sidebar beside them. */
export function setApp(node: unknown): void {
  app = node as PageNode | null;
}

export const frontSheet = (): Layer | null => sheets.at(-1) ?? null;
export const frontScreen = (): Layer | null => screens.at(-1) ?? null;
export const appNode = (): PageNode | null => app;

const parentOf = (node: PageNode): PageNode | null => node.parentNode ?? node.parent ?? null;

/**
 * The pages behind the one in front, each with all that belongs to it, such as
 * the bar of the tabs under a page that was opened from one, and the sheets
 * that aren't in front.
 */
export function outOfSight(): ReadonlySet<PageNode> {
  const nodes = new Set<PageNode>();
  const page = frontScreen()?.node() ?? null;
  const holdsPage = new Set<PageNode>();
  for (let up = page; up; up = parentOf(up)) holdsPage.add(up);
  for (const ref of loadedPages) {
    let node = ref.current as PageNode | null;
    if (!node || !page || node === page) continue;
    // Up to where the way to the page in front branches off.
    for (let up = parentOf(node); up && !holdsPage.has(up); up = parentOf(up)) node = up;
    nodes.add(node);
  }
  const sheet = frontSheet()?.node() ?? null;
  for (const ref of loadedSheets) {
    const node = ref.current as PageNode | null;
    if (node && node !== sheet) nodes.add(node);
  }
  return nodes;
}

export function subscribeLayers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The id of the layer in front. */
export const useFrontLayer = (): number =>
  useSyncExternalStore(
    subscribeLayers,
    () => frontSheet()?.id ?? PAGE_LAYER,
    () => PAGE_LAYER,
  );

// ---------------------------------------------------------------------------
// The lock screen, over all of it
// ---------------------------------------------------------------------------

let coverBack: (() => void) | null = null;

/** Says what Back does while the whole app is covered, or null when it isn't any more. */
export function coverApp(back: (() => void) | null): void {
  coverBack = back;
}

/** What Back does instead of closing what is under the cover. */
export const backOnCover = (): (() => void) | null => coverBack;

/**
 * Draws what goes on top of a layer, given its id and whether it is a drawer
 * on the right. A sheet is a window of its own on a phone, so what has to stay
 * in front of one has to be inside it.
 */
export const LayerOverlay = createContext<((layer: number, drawer?: boolean) => ReactNode) | null>(
  null,
);
