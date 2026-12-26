import type { FingerAnswer, LockPhone } from './phone';

/** The web app has no lock of its own. (The phone uses phone.ts.) */
export const lockPhone = (): LockPhone | null => null;
export const readKept = async (): Promise<string | null> => null;
export const writeKept = async (_value: string | null): Promise<void> => {};
export const hasFinger = async (): Promise<boolean> => false;
export const askFinger = async (_title: string): Promise<FingerAnswer> => 'missing';
