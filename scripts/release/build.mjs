// The app and the server as they go to Cloudflare, into dist/web and dist/release.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { build } from 'vite';
import { bundleRelease } from '../bundle.mjs';
import { root } from '../host.mjs';
import { place } from '../places.mjs';
import { stop } from './cloudflare.mjs';

const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
/** What is being built: the commit, marked when there is more here than that. */
export const revision = () => git('rev-parse', '--short=12', 'HEAD') + (git('status', '--porcelain') ? '-changed' : '');

export async function built() {
  if (process.env.SCRY_DIST) stop('Unset SCRY_DIST: what goes to Cloudflare is always built into dist.');
  const dir = join(root, 'dist/release'); mkdirSync(dir, { recursive: true });
  const [code] = await Promise.all([bundleRelease(), build({ configFile: root + 'vite.config.ts', logLevel: 'error', build: { sourcemap: 'hidden' } })]);
  writeFileSync(join(dir, 'server.js'), place(code, join(root, 'dist')));
  copyFileSync(createRequire(import.meta.url).resolve('@open-spaced-repetition/binding-wasm32-wasip1/wasm.wasm'), join(dir, 'fit.wasm'));
  const size = ['server.js', 'fit.wasm'].reduce((n, f) => n + gzipSync(readFileSync(join(dir, f))).length, 0) / 1e6;
  if (size > 9) stop(`The server is ${size.toFixed(1)} MB once squeezed, and Cloudflare takes 10.`);
  return { build: revision(), commit: git('rev-parse', 'HEAD'), server: `${(statSync(join(dir, 'server.js')).size / 1e6).toFixed(1)} MB, ${size.toFixed(1)} MB squeezed with the compiled part` };
}
if (import.meta.main) console.log(await built());
