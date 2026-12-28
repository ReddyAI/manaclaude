import type { Device, TwoStepSetup, TwoStepStatus } from '@manaclaude/shared';
import { noteStatement, type Note } from '../changes/record';
import type { Env } from '../env';
import {
  deleteCredentials,
  loadCredentials,
  prepareCredentials,
  saveCredentials,
} from '../sync/credentials';
import { ApiError, badRequest, conflict, notFound } from '../util/errors';
import { newId, nowIso, sha256Hex } from '../util/ids';
import { newTotpKey, stepOfCode, totpUri } from './totp';

/**
 * Two-step sign-in. While it is on, APP_API_TOKEN opens one thing: connecting a
 * phone or browser with a code from an authenticator app (or a backup code).
 * Each device then has a token of its own, kept here as a hash, that works until
 * it is signed out. Claude's and Perplexity's sign-in page asks for a code too
 * (mcp/authorize.ts).
 *
 * The way out when the phone and the codes are both lost is the GitHub workflow
 * "Turn off two-step sign-in" (turnOffTwoStep in backend/recovery/operations.ts),
 * which empties the same tables.
 */

/** Rows of connection_credentials: the key in use, and the one being set up. */
const KEY = 'two_step';
const NEW_KEY = 'two_step_new';

export const DEVICE_TOKEN_PREFIX = 'pbd_';
export const TRIES = 5;
export const LOCK_MINUTES = 15;
export const BACKUP_CODES = 10;
/** "Last used" is right to about this long, so reading doesn't write every time. */
const USED_EVERY_MS = 10 * 60_000;

const enc = new TextEncoder();
const hashOf = (text: string) => sha256Hex(enc.encode(text));

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

/** A row for the record of changes. It never holds a code, a key or a token. */
const noted = (db: D1Database, what: Note['what'], title: string | null = null) =>
  noteStatement(db, { what, kind: 'sign_in', title });

// -- backup codes ---------------------------------------------------------------------

/** The alphabet without I and O, which read like 1 and 0. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LETTERS = 12;

/** Twelve letters (55 bits) as KQXM-TRWB-HDPC. */
export function newBackupCode(): string {
  let text = '';
  while (text.length < CODE_LETTERS)
    for (const byte of crypto.getRandomValues(new Uint8Array(CODE_LETTERS)))
      // Bytes past the last whole multiple of 24 would make some letters likelier.
      if (byte < 240 && text.length < CODE_LETTERS) text += LETTERS[byte % LETTERS.length]!;
  return text.match(/.{4}/g)!.join('-');
}

/** What was typed, without the spaces, dashes and small letters. */
const plain = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function newBackupCodes(db: D1Database) {
  const codes = Array.from({ length: BACKUP_CODES }, newBackupCode);
  const hashes = await Promise.all(codes.map((code) => hashOf(plain(code))));
  return {
    codes,
    writes: [
      db.prepare('DELETE FROM two_step_codes'),
      ...hashes.map((hash) =>
        db.prepare('INSERT INTO two_step_codes (code_hash) VALUES (?)').bind(hash),
      ),
    ],
  };
}

// -- who is asking --------------------------------------------------------------------

export async function isTwoStepOn(db: D1Database): Promise<boolean> {
  return (await db.prepare('SELECT 1 AS yes FROM two_step WHERE id = 1').first()) !== null;
}

/** The device a token belongs to, or null: signed out, or two-step sign-in is off. */
export async function deviceOf(
  db: D1Database,
  token: string,
  opts: { now: Date; mayWrite: boolean },
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT devices.id, devices.last_used_at FROM devices
       JOIN two_step ON two_step.id = 1 WHERE devices.token_hash = ?`,
    )
    .bind(await hashOf(token))
    .first<{ id: string; last_used_at: string }>();
  if (!row) return null;
  if (opts.mayWrite && opts.now.getTime() - Date.parse(row.last_used_at) >= USED_EVERY_MS)
    await db
      .prepare('UPDATE devices SET last_used_at = ? WHERE id = ?')
      .bind(nowIso(opts.now), row.id)
      .run();
  return row.id;
}

async function newDevice(db: D1Database, name: string, now: Date) {
  const id = newId('dev');
  const token = DEVICE_TOKEN_PREFIX + base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const at = nowIso(now);
  return {
    id,
    token,
    write: db
      .prepare(
        `INSERT INTO devices (id, token_hash, name, connected_at, last_used_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(id, await hashOf(token), name, at, at),
  };
}

export async function twoStepStatus(
  db: D1Database,
  current: string | null,
): Promise<TwoStepStatus> {
  const [state, codes, devices] = await db.batch([
    db.prepare('SELECT turned_on_at FROM two_step WHERE id = 1'),
    db.prepare('SELECT COUNT(*) AS n FROM two_step_codes WHERE used_at IS NULL'),
    db.prepare(
      `SELECT id, name, connected_at, last_used_at FROM devices
       ORDER BY last_used_at DESC, connected_at DESC, id`,
    ),
  ]);
  const since = (state!.results[0] as { turned_on_at: string } | undefined)?.turned_on_at ?? null;
  if (since === null) return { on: false, since, backupCodesLeft: 0, devices: [] };
  return {
    on: true,
    since,
    backupCodesLeft: (codes!.results[0] as { n: number }).n,
    devices: (
      devices!.results as {
        id: string;
        name: string;
        connected_at: string;
        last_used_at: string;
      }[]
    ).map((row): Device => ({
      id: row.id,
      name: row.name,
      connectedAt: row.connected_at,
      lastUsedAt: row.last_used_at,
      current: row.id === current,
    })),
  };
}

// -- turning it on and off --------------------------------------------------------------

const alreadyOn = () => conflict('Two-step sign-in is on already.', 'two_step_on');
const isOff = () => conflict('Two-step sign-in is off.', 'two_step_off');

/** Makes a new key. It does nothing until turnOn() is given a code made with it. */
export async function setUp(env: Env): Promise<TwoStepSetup> {
  if (await isTwoStepOn(env.DB)) throw alreadyOn();
  const key = newTotpKey();
  await saveCredentials(env, NEW_KEY, { key }, { replace: true });
  return { key, uri: totpUri(key) };
}

export async function turnOn(
  env: Env,
  input: { code: string; deviceName: string },
  now: Date,
): Promise<{ token: string; device: string; backupCodes: string[] }> {
  if (await isTwoStepOn(env.DB)) throw alreadyOn();
  const { key } = await loadCredentials(env, NEW_KEY);
  if (!key) throw conflict('Start again: there is no new key to check the code with.', 'no_key');
  const step = await stepOfCode(key, plain(input.code), now);
  if (step === null) throw wrongCode();
  const device = await newDevice(env.DB, input.deviceName, now);
  const backup = await newBackupCodes(env.DB);
  try {
    await env.DB.batch([
      // Fails, and everything with it, when another device was quicker.
      env.DB.prepare('INSERT INTO two_step (id, turned_on_at, last_step) VALUES (1, ?, ?)').bind(
        nowIso(now),
        step,
      ),
      await prepareCredentials(env, KEY, { key }, { replace: true }),
      env.DB.prepare('DELETE FROM connection_credentials WHERE connection_id = ?').bind(NEW_KEY),
      env.DB.prepare('DELETE FROM devices'),
      device.write,
      ...backup.writes,
      noted(env.DB, 'turned_on', input.deviceName),
    ]);
  } catch (e) {
    if (await isTwoStepOn(env.DB)) throw alreadyOn();
    throw e;
  }
  return { token: device.token, device: device.id, backupCodes: backup.codes };
}

/** Everything that belongs to it goes, so APP_API_TOKEN opens the API again. */
export async function turnOff(env: Env, code: string, now: Date): Promise<void> {
  await checkCode(env, code, now);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM two_step'),
    env.DB.prepare('DELETE FROM two_step_codes'),
    env.DB.prepare('DELETE FROM devices'),
    noted(env.DB, 'turned_off'),
  ]);
  await deleteCredentials(env, KEY);
}

export async function replaceBackupCodes(env: Env, code: string, now: Date): Promise<string[]> {
  await checkCode(env, code, now);
  const backup = await newBackupCodes(env.DB);
  await env.DB.batch([...backup.writes, noted(env.DB, 'new_codes')]);
  return backup.codes;
}

// -- devices ------------------------------------------------------------------------------

export async function connectDevice(
  env: Env,
  input: { code: string; deviceName: string },
  now: Date,
): Promise<{ token: string }> {
  await checkCode(env, input.code, now, input.deviceName);
  const device = await newDevice(env.DB, input.deviceName, now);
  await env.DB.batch([device.write, noted(env.DB, 'signed_in', input.deviceName)]);
  return { token: device.token };
}

export async function signOutDevice(db: D1Database, id: string): Promise<void> {
  const name = await db
    .prepare('SELECT name FROM devices WHERE id = ?')
    .bind(id)
    .first<string>('name');
  if (name === null) throw notFound('That device is signed out already.');
  await db.batch([
    db.prepare('DELETE FROM devices WHERE id = ?').bind(id),
    noted(db, 'signed_out', name),
  ]);
}

// -- checking a code -----------------------------------------------------------------------

const wrongCode = () =>
  new ApiError(
    403,
    'wrong_code',
    "That code isn't right. Type the one your authenticator app shows now. If it keeps failing, set that phone's clock to automatic.",
  );

/**
 * Lets a right code through and refuses every other one. Each try is counted
 * before the code is looked at, in the database, so tries sent at the same
 * moment or from other addresses count together: five wrong ones and no code is
 * looked at for a quarter of an hour. Only someone who gave the API token or the
 * owner password gets this far, so a stranger can't lock you out.
 */
export async function checkCode(
  env: Env,
  typed: string,
  now: Date,
  /** What wants to come in, for the record of changes. */
  by: string | null = null,
): Promise<void> {
  try {
    await takeCode(env, typed, now);
  } catch (e) {
    // While no code is looked at (429) there is nothing new to write down.
    if (e instanceof ApiError && e.status === 403) await noted(env.DB, 'refused', by).run();
    throw e;
  }
}

async function takeCode(env: Env, typed: string, now: Date): Promise<void> {
  const code = plain(typed);
  const digits = /^\d{6}$/.test(code);
  if (!digits && !(code.length === CODE_LETTERS && /^[A-Z]+$/.test(code)))
    throw badRequest(
      `Type the six digits from your authenticator app, or one backup code of ${CODE_LETTERS} letters.`,
      'not_a_code',
    );
  const db = env.DB;
  const at = nowIso(now);
  const counted = await db
    .prepare(
      `UPDATE two_step SET
         tries = CASE WHEN locked_until IS NULL THEN tries + 1 ELSE 1 END,
         locked_until = CASE WHEN locked_until IS NULL AND tries + 1 >= ?1 THEN ?2 ELSE NULL END
       WHERE id = 1 AND (locked_until IS NULL OR locked_until <= ?3) RETURNING tries`,
    )
    .bind(TRIES, nowIso(new Date(now.getTime() + LOCK_MINUTES * 60_000)), at)
    .first();
  if (!counted) {
    const row = await db
      .prepare('SELECT locked_until FROM two_step WHERE id = 1')
      .first<{ locked_until: string | null }>();
    if (!row) throw isOff();
    const left = row.locked_until ? Date.parse(row.locked_until) - now.getTime() : 0;
    const minutes = Math.max(1, Math.ceil(left / 60_000));
    throw new ApiError(
      429,
      'too_many_codes',
      `Too many wrong codes. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    );
  }
  if (digits) await takeAuthenticatorCode(env, code, now);
  else await takeBackupCode(db, code, at);
}

const RIGHT = 'tries = 0, locked_until = NULL';

async function takeAuthenticatorCode(env: Env, code: string, now: Date): Promise<void> {
  const { key } = await loadCredentials(env, KEY).catch((): { key?: string } => ({}));
  if (!key)
    throw new ApiError(
      503,
      'not_configured',
      "The key for these codes can't be read, because CREDENTIALS_SECRET has changed. Use a backup code.",
    );
  const step = await stepOfCode(key, code, now);
  if (step === null) throw wrongCode();
  const used = await env.DB.prepare(
    `UPDATE two_step SET last_step = ?, ${RIGHT} WHERE id = 1 AND last_step < ? RETURNING id`,
  )
    .bind(step, step)
    .first();
  if (!used)
    throw new ApiError(
      403,
      'used_code',
      'That code was used already. Wait for the next one, half a minute at most.',
    );
}

async function takeBackupCode(db: D1Database, code: string, at: string): Promise<void> {
  const used = await db
    .prepare(
      'UPDATE two_step_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL RETURNING code_hash',
    )
    .bind(at, await hashOf(code))
    .first();
  if (!used)
    throw new ApiError(403, 'wrong_code', "That backup code isn't right, or it was used already.");
  await db.prepare(`UPDATE two_step SET ${RIGHT} WHERE id = 1`).run();
}
