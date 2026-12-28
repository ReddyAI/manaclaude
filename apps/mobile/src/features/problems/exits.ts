import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { placesOf, PROBLEM_SHAPES } from '@manaclaude/shared';
import { addProblem } from './problems';

/** `modules/exit-reasons`, in the Android app only. */
export interface ExitReasons {
  /** How the app ended since then, when it was by itself (Android 11 and later). The newest first. */
  since(after: number): Promise<Exit[]>;
}
export interface Exit {
  at: number;
  kind: 'crash' | 'native_crash' | 'not_answering';
  /** The class of the error, if the app could still write it down. */
  name: string | null;
  /** Lines of a stack: where it was. */
  place: string;
}

const KEY = 'passbook.exits';
const NAME = {
  crash: 'Crash',
  native_crash: 'NativeCrash',
  not_answering: 'NotAnswering',
} as const;

/**
 * Asks Android why the app ended last time, and reports what it did by itself. The
 * first time ever only the moment is noted, so nothing from before is reported.
 */
export async function noteExits(
  phone: ExitReasons | null = requireOptionalNativeModule<ExitReasons>('PassbookExitReasons'),
): Promise<void> {
  if (!phone) return;
  const seen = Number(await AsyncStorage.getItem(KEY));
  const now = Date.now();
  if (seen > 0)
    for (const { at, kind, name, place } of (await phone.since(seen)).reverse()) {
      // "java.lang.IllegalStateException": the last part says it.
      const short = name?.split('.').pop() ?? '';
      addProblem({
        id: `exit_${at}`,
        kind,
        at,
        name: PROBLEM_SHAPES.name.test(short) ? short : NAME[kind],
        message: null,
        places: placesOf(place),
        parts: [],
      });
    }
  await AsyncStorage.setItem(KEY, String(now));
}
