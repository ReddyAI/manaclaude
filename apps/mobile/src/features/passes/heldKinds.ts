import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Pass, PassCodeKind } from '@manaclaude/shared';

/**
 * Kinds of barcode the backend couldn't keep, because it is older than this
 * app. They stay on this device, each with the code it belongs to, until a
 * newer backend takes them (passesStore). Another backend starts from none.
 */
const KEY = 'passbook.passCodeKinds';

type Held = Record<string, { kind: PassCodeKind; code: string }>;

export async function readHeldKinds(scope: string): Promise<Held> {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null') as {
      scope?: string;
      kinds?: Held;
    } | null;
    return saved?.scope === scope ? (saved.kinds ?? {}) : {};
  } catch {
    return {};
  }
}

/** Keeps the kind of this pass's code here, or forgets it. */
export async function holdKind(
  scope: string,
  id: string,
  held: { kind: PassCodeKind; code: string } | null,
): Promise<void> {
  const { [id]: before, ...others } = await readHeldKinds(scope);
  if (!before && !held) return;
  const kinds = held ? { ...others, [id]: held } : others;
  await AsyncStorage.setItem(KEY, JSON.stringify({ scope, kinds })).catch(() => {});
}

/** The pass with the kind held here, where the backend has none for the same code. */
export function withHeldKind(pass: Pass, held: Held): Pass {
  const mine = held[pass.id];
  return mine && !pass.codeKind && mine.code === pass.code
    ? { ...pass, codeKind: mine.kind }
    : pass;
}
