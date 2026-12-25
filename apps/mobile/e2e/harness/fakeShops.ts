import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import type { FakeAmazon } from '../../../../extensions/orders/test/fakes/amazon';
import { FAKE_KEY, type FakeTarget } from '../../../../extensions/orders/test/fakes/target';

/** Puts the made-up Amazon and Target behind the shops' own addresses, for one browser. */

const HOSTS = ['www.amazon.com', 'www.target.com', 'api.target.com'];

/** Tells the browser to look for the shops on this computer. */
export const shopArgs = (port: number) => [
  `--host-resolver-rules=${HOSTS.map((h) => `MAP ${h}:443 127.0.0.1:${port}`).join(',')}`,
  '--ignore-certificate-errors',
  '--no-proxy-server',
];

export interface Shops {
  amazon: FakeAmazon;
  target: FakeTarget;
}

/** Target's own order page asks its API with the key its pages carry. */
const TARGET_PAGE = `<!doctype html><title>Target</title><h1>Orders</h1><script>
  fetch('https://api.target.com/post_orders/v1/orders/history?page_number=1&page_size=1&order_purchase_type=ONLINE', {
    credentials: 'include',
    headers: { 'x-api-key': '${FAKE_KEY}' },
  });
</script>`;

function certificate(dir: string): { key: Buffer; cert: Buffer } {
  const key = path.join(dir, 'shops-key.pem');
  const cert = path.join(dir, 'shops-cert.pem');
  if (!fs.existsSync(cert))
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'],
        ...['-subj', '/CN=shops.test', '-keyout', key, '-out', cert],
      ],
      { stdio: 'ignore' },
    );
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

export async function startShops(dir: string, port: number, shops: Shops): Promise<https.Server> {
  const server = https.createServer(certificate(dir), (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const host = (req.headers.host ?? '').replace(/:\d+$/, '');
      const html = { 'content-type': 'text/html; charset=utf-8' };
      if (host === 'www.target.com') return void res.writeHead(200, html).end(TARGET_PAGE);
      const request = {
        method: req.method ?? 'GET',
        url: `https://${host}${req.url ?? '/'}`,
        body: Buffer.concat(chunks).toString('utf8'),
        headers: req.headers as Record<string, string>,
      };
      if (host === 'api.target.com') {
        const cors = {
          'access-control-allow-origin': 'https://www.target.com',
          'access-control-allow-credentials': 'true',
          'access-control-allow-headers': 'x-api-key, accept',
        };
        if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end();
        const { status, text } = shops.target.answer(request);
        return void res
          .writeHead(status, { ...cors, 'content-type': 'application/json' })
          .end(text);
      }
      const { status, text, url } = shops.amazon.answer(request);
      // Asked for something else while signed out: Amazon leads to its sign-in.
      if (url && !request.url.startsWith('https://www.amazon.com/ap/'))
        return void res.writeHead(302, { location: url }).end();
      res.writeHead(status, html).end(text);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}

function build(...args: string[]): void {
  const script = path.resolve(__dirname, '../../../../extensions/orders/build.mjs');
  const r = spawnSync('node', [script, ...args], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`The extension didn't build:\n${r.stdout}\n${r.stderr}`);
}

/** Builds the extension into a folder of the run, allowed to talk to the local Worker. */
export function buildExtension(dir: string): string {
  build('--out', dir, '--allow', 'http://127.0.0.1/*');
  return path.join(dir, 'passbook-orders');
}

/** Puts the extension people download into a website's folder. */
export function putExtensionInto(site: string, dir: string): void {
  build('--out', path.join(dir, 'to-download'), '--into', site);
}
