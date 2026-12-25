// Builds the extension into dist/passbook-orders and packs it as dist/passbook-orders.zip.
//   node build.mjs
//   node build.mjs --out <folder>               somewhere else
//   node build.mjs --into <folder>              also puts the ZIP into a website, to download there
//   node build.mjs --allow http://127.0.0.1/*   may use this address without asking (for tests)
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { zipSync } from 'fflate';

const { values: asked } = parseArgs({
  options: {
    out: { type: 'string' },
    into: { type: 'string' },
    allow: { type: 'string', multiple: true },
  },
});
const here = path.dirname(fileURLToPath(import.meta.url));
const name = 'passbook-orders';
const dist = path.resolve(asked.out ?? path.join(here, 'dist'));
const out = path.join(dist, name);
const zipFile = path.join(dist, `${name}.zip`);

await rm(out, { recursive: true, force: true });
await rm(zipFile, { force: true });
await mkdir(out, { recursive: true });
await cp(path.join(here, 'public'), out, { recursive: true });

const manifestFile = path.join(out, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
manifest.version = JSON.parse(await readFile(path.join(here, 'package.json'), 'utf8')).version;
manifest.host_permissions.push(...(asked.allow ?? []));
await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

const common = {
  bundle: true,
  target: 'chrome120',
  outdir: out,
  absWorkingDir: here,
  legalComments: 'none',
  logLevel: 'warning',
};
await build({ ...common, format: 'esm', entryPoints: ['src/background.ts', 'src/popup.ts'] });
// Scripts put into a tab are plain scripts there.
await build({
  ...common,
  format: 'iife',
  entryPoints: ['src/page/amazon.ts', 'src/page/target.ts'],
});

const files = {};
for (const entry of await readdir(out, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const file = path.join(entry.parentPath, entry.name);
  // No folder of its own in the ZIP: Windows and macOS make one named after the file.
  files[path.relative(out, file).split(path.sep).join('/')] = new Uint8Array(await readFile(file));
}
// The same files give the same ZIP, whenever it's built.
const zip = zipSync(files, { level: 9, mtime: new Date('2026-01-01T00:00:00') });
await writeFile(zipFile, zip);
if (asked.into) await cp(zipFile, path.join(asked.into, `${name}.zip`));
const kb = Math.ceil(zip.length / 1024);
process.stdout.write(`${name} ${manifest.version}: ${Object.keys(files).length} files, ${kb} KB\n`);
