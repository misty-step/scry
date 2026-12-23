import { build, context } from 'esbuild';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './host.mjs';

/** Compiled code cannot be inside a script. The host hands it over beside the script, under this name. */
const compiled = { name: 'compiled', setup(b) { b.onResolve({ filter: /binding-wasm32-wasip1\/wasm\.wasm$/ }, () => ({ path: './fit.wasm', external: true })); } };
/** Finished topics are two megabytes of data. Read as data they are ready in a fraction of the time they take as program text, and a worker has one second to start. */
const data = { name: 'data', setup(b) { b.onLoad({ filter: /\.json$/ }, ({ path }) => ({ contents: `export default JSON.parse(${JSON.stringify(JSON.stringify(JSON.parse(readFileSync(path, 'utf8'))))})`, loader: 'js' })); } };
const server = { entryPoints: [join(root, 'src/server/index.ts')], bundle: true, format: 'esm', target: 'es2024', platform: 'neutral', mainFields: ['module', 'main'], conditions: ['workerd', 'worker', 'import', 'default'], external: ['node:*', 'cloudflare:*'], loader: { '.md': 'text', '.txt': 'text', '.sql': 'text', '.html': 'text', '': 'text', '.bin': 'binary' }, plugins: [compiled], write: false, logLevel: 'warning', sourcemap: 'inline', define: { 'process.env.NODE_ENV': '"production"' } };
/** With `stdin`, a test can put its own door in front of the server. */
export const bundleServer = async (stdin) => (await build(stdin ? { ...server, entryPoints: undefined, stdin } : server)).outputFiles[0].text;
/** The same server for Cloudflare: small, because it is read afresh wherever someone opens Scry. Its map is still inside it, for `place` to take out. */
export const bundleRelease = async () => (await build({ ...server, plugins: [compiled, data], minify: true, legalComments: 'none' })).outputFiles[0].text;
export async function watchServer(changed) {
  const c = await context({ ...server, plugins: [compiled, { name: 'tell', setup(b) { b.onEnd((r) => { if (!r.errors.length) changed(r.outputFiles[0].text); }); } }] });
  await c.watch(); return c;
}
