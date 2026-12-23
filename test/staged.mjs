// The build that goes to Cloudflare, running here under production's own rules: not local, sign-in codes only by email, jobs through the real queue one at a time.
//   PORT=4906 SCRY_STATE=<empty folder> node test/staged.mjs [--real]       letters can be read at <address>:<port + 1000>/
// Then: QA_EMAIL=you@example.com node scripts/release/smoke.mjs http://localhost:4906 --inbox http://localhost:5906/
// GATE and ONLY_TO work as on a preview. Models are stand-ins that cost nothing, unless --real. INSPECT=<port> lets the browser's tools look
// inside, at memory above all: Cloudflare allows 128 MB, and nothing here enforces it.
if (process.argv.includes('--real')) await import('../scripts/key.mjs');
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { migrate, root } from '../scripts/host.mjs';
import { models } from './models.ts';

const port = Number(process.env.PORT ?? 4906), state = process.env.SCRY_STATE, real = process.argv.includes('--real'), home = `http://localhost:${port}/`; if (!state) { console.error('Say where: SCRY_STATE=<folder>'); process.exit(64); }
mkdirSync(state, { recursive: true }); const stand = real ? null : await models(), file = (n) => readFileSync(join(root, 'dist/release', n)), letters = [], { queues, vars } = JSON.parse(readFileSync(join(root, 'wrangler.production.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '')), [q] = queues.consumers;
const post = createServer((_, r) => r.setHeader('content-type', 'application/json').end(JSON.stringify(letters))).listen(port + 1000, '127.0.0.1');
const POST = `import { WorkerEntrypoint } from 'cloudflare:workers'; export class Post extends WorkerEntrypoint { async send(m) { await this.env.OUT.fetch('http://out/', { method: 'POST', body: JSON.stringify(m) }); return { messageId: '1' }; } } export default { fetch: () => new Response() };`;
const mf = new Miniflare(convertV4MiniflareOptions({ port, host: '127.0.0.1', resourcePersistencePath: join(state, 'data'), log: new Log(LogLevel.WARN), ...(process.env.INSPECT ? { inspectorPort: Number(process.env.INSPECT) } : {}), workers: [
  { name: 'scry', modules: [{ type: 'ESModule', path: 'server.js', contents: file('server.js').toString() }, { type: 'CompiledWasm', path: 'fit.wasm', contents: file('fit.wasm') }], compatibilityDate: '2026-12-01', d1Databases: { DB: 'scry' }, r2Buckets: { FILES: 'scry' }, queueProducers: { JOBS: 'jobs' }, queueConsumers: { jobs: { maxBatchSize: q.max_batch_size, maxBatchTimeout: q.max_batch_timeout, maxRetries: q.max_retries } }, serviceBindings: { SEND_EMAIL: { name: 'post', entrypoint: 'Post' } },
    bindings: { ...vars, MOUNTS: home, AUTH_SECRET: 'only-for-this-practice-run-0123456789', BUILD: 'staged', VAPID_PUBLIC: 'x', VAPID_PRIVATE: 'x', OPENROUTER_API_KEY: real ? process.env.OPENROUTER_API_KEY : 'test', ...(stand ? { MODEL_API: stand.url } : {}), ...Object.fromEntries(['GATE', 'ONLY_TO', 'STRIPE_API', 'STRIPE_MODE', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'OPERATORS'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])) },
    assets: { directory: join(root, 'dist/web'), binding: 'ASSETS', routerConfig: { invoke_user_worker_ahead_of_assets: true, has_user_worker: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } } },
  { name: 'post', modules: [{ type: 'ESModule', path: 'post.mjs', contents: POST }], compatibilityDate: '2026-12-01', serviceBindings: { OUT: async (r) => { letters.push({ ...(await r.json()), at: Date.now() }); return new Response('ok'); } } },
] })); await mf.ready; await migrate(await mf.getD1Database('DB', 'scry'));
const clock = setInterval(async () => { try { await (await mf.getWorker('scry')).scheduled({ cron: '* * * * *' }); } catch (e) { console.error('clock', e.message); } }, 60_000);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { clearInterval(clock); await mf.dispose(); post.close(); await stand?.stop(); process.exit(0); });
console.log(`READY ${home}, letters at http://localhost:${port + 1000}/. To stop: kill ${process.pid}`);
