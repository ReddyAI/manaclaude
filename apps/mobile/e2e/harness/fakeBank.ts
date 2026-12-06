import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { E2E_CREDENTIALS_SECRET, executeSql } from './worker';

/**
 * A stand-in SimpleFIN Bridge on 127.0.0.1, for the month-backfill test. The
 * local Worker reaches it through the connection's saved access URL, so the
 * real Worker and the real SimpleFIN adapter run; only the bank is invented.
 * It answers `GET /simplefin/accounts` like SimpleFIN's protocol (amounts as
 * decimal strings, dates as epoch seconds), with a few invented rows inside
 * whatever window the Worker asks for.
 */

export interface FakeRequest {
  account: string | null;
  start: string | null;
  end: string | null;
  authorization: string | undefined;
}

export interface FakeBank {
  port: number;
  /** Every request the Worker made, in order. */
  requests: FakeRequest[];
  close(): Promise<void>;
}

/** The rows sent for a window starting on `start` ("YYYY-MM-DD"). Invented. */
export function fakeRows(start: string) {
  const at = (day: number) =>
    Date.parse(`${start.slice(0, 7)}-${String(day).padStart(2, '0')}T12:00:00Z`) / 1000;
  return [
    { id: 'e2e-sf-1', posted: at(5), amount: '-12.34', description: 'E2E bank groceries' },
    { id: 'e2e-sf-2', posted: at(20), amount: '250.00', description: 'E2E bank refund' },
    // Pending rows are never added by a backfill.
    {
      id: 'e2e-sf-pending',
      posted: 0,
      transacted_at: at(21),
      pending: true,
      amount: '-5.00',
      description: 'E2E bank pending',
    },
  ];
}

export async function startFakeSimplefin(accountExternalId: string): Promise<FakeBank> {
  const requests: FakeRequest[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/simplefin/accounts') {
      res.writeHead(404).end();
      return;
    }
    const start = url.searchParams.get('start-date');
    requests.push({
      account: url.searchParams.get('account'),
      start,
      end: url.searchParams.get('end-date'),
      authorization: req.headers.authorization,
    });
    const startDate = new Date(Number(start) * 1000).toISOString().slice(0, 10);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        errors: [],
        accounts: [
          {
            id: accountExternalId,
            name: 'Everyday Checking',
            currency: 'USD',
            balance: '8420.17',
            transactions: fakeRows(startDate),
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** The Worker's credential encryption (backend/src/sync/credentials.ts), with the e2e key. */
async function encrypt(values: Record<string, string>) {
  const enc = new TextEncoder();
  const subtle = webcrypto.subtle;
  const base = await subtle.importKey('raw', enc.encode(E2E_CREDENTIALS_SECRET), 'HKDF', false, [
    'deriveKey',
  ]);
  const key = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode('mana-credentials-v1'),
      info: new Uint8Array(),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const cipher = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(JSON.stringify(values)),
  );
  return {
    iv: Buffer.from(iv).toString('base64'),
    ciphertext: Buffer.from(cipher).toString('base64'),
  };
}

function runSql(runDir: string, persistDir: string, name: string, sql: string): void {
  const file = path.join(runDir, name);
  fs.writeFileSync(file, sql);
  executeSql(runDir, persistDir, file);
}

/** Saves invented credentials for a connection straight into the local database. */
export async function plantCredentials(
  runDir: string,
  persistDir: string,
  connectionId: string,
  values: Record<string, string>,
): Promise<void> {
  const { iv, ciphertext } = await encrypt(values);
  runSql(
    runDir,
    persistDir,
    'plant-credentials.sql',
    `INSERT INTO connection_credentials (connection_id, iv, ciphertext, updated_at)
     VALUES ('${connectionId}', '${iv}', '${ciphertext}', '${new Date().toISOString()}')
     ON CONFLICT (connection_id) DO UPDATE SET iv = excluded.iv,
       ciphertext = excluded.ciphertext, updated_at = excluded.updated_at;\n`,
  );
}

export function removeCredentials(runDir: string, persistDir: string, connectionId: string): void {
  runSql(
    runDir,
    persistDir,
    'remove-credentials.sql',
    `DELETE FROM connection_credentials WHERE connection_id = '${connectionId}';\n`,
  );
}
