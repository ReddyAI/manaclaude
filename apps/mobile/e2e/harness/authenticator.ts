import { createHmac } from 'node:crypto';

/**
 * An authenticator app, written apart from the Worker's own code (which is
 * backend/src/services/totp.ts), so that one checks the other.
 */
const STEP_MS = 30_000;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function codeOf(key: string, step: number): string {
  const bits = [...key].map((c) => LETTERS.indexOf(c).toString(2).padStart(5, '0')).join('');
  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', bytes).update(counter).digest();
  const at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * Gives a code the Worker hasn't seen, each time it is asked. No code works
 * twice, but the next one does already, as for a phone whose clock is ahead, so
 * this waits only when it is asked a third time within a minute.
 */
export function authenticator(key: string): () => Promise<string> {
  let last = 0;
  return async () => {
    const now = () => Math.floor(Date.now() / STEP_MS);
    last = Math.max(now(), last + 1);
    while (last > now() + 1) await new Promise((r) => setTimeout(r, 500));
    return codeOf(key, last);
  };
}
