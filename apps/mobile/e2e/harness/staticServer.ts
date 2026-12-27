import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
};

/**
 * Serves the exported single-page web build. A path with no file behind it
 * gets index.html, as a static host's fallback does, so deep links load.
 * `POST /worker/<port>` is how a test process asks for its Worker.
 */
export function serveStatic(
  root: string,
  port: number,
  readyWorker: (port: number) => Promise<void>,
): Promise<http.Server> {
  const base = path.resolve(root);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'POST') {
      readyWorker(Number(url.pathname.replace('/worker/', ''))).then(
        () => res.writeHead(204).end(),
        (e: unknown) => res.writeHead(500).end(String(e)),
      );
      return;
    }
    const wanted = path.resolve(base, `.${decodeURIComponent(url.pathname)}`);
    const inside = wanted === base || wanted.startsWith(base + path.sep);
    let file = inside ? wanted : path.join(base, 'index.html');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(base, 'index.html');
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
