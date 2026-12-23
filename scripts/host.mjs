// Runs Scry's server on this machine: the real Worker runtime, with a saved database, files, queue and a clock.
import { createECDH, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';

export const root = new URL('..', import.meta.url).pathname;
/** Where the built app goes. Several people working at once each set their own. */
export const dist = () => process.env.SCRY_DIST ?? join(root, 'dist');
export const stateDir = () => process.env.SCRY_STATE ?? join(homedir(), '.local/share/scry-next');

/** Made once for this machine and kept beside the data, never in the repository. */
function secrets(state) {
  const file = join(state, 'secrets.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const key = createECDH('prime256v1'); key.generateKeys();
  const made = { AUTH_SECRET: randomBytes(32).toString('base64url'), VAPID_PUBLIC: key.getPublicKey().toString('base64url'), VAPID_PRIVATE: key.getPrivateKey().toString('base64url') };
  writeFileSync(file, JSON.stringify(made)); chmodSync(file, 0o600); return made;
}

const statements = (sql) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
/** Every table, in order: the shared ones, then each area's own schema.sql. All of it is safe to run again. */
export async function migrate(db) {
  const areas = readdirSync(join(root, 'src/server'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${d.name}/schema.sql`).filter((f) => existsSync(join(root, 'src/server', f))).sort();
  for (const file of ['db/accounts.sql', 'db/learning.sql', ...areas]) {
    const all = statements(readFileSync(join(root, 'src/server', file), 'utf8')), adds = all.filter((s) => /^ALTER TABLE \S+ ADD COLUMN /i.test(s));
    await db.batch(all.filter((s) => !adds.includes(s)).map((s) => db.prepare(s)));
    for (const s of adds) await db.prepare(s).run().catch((e) => { if (!/duplicate column/i.test(e.message)) throw e; });     // it is there already
  }
}

export async function host({ port, script, assets, mounts, env = {}, state = stateDir(), quiet = false }) {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const pass = Object.fromEntries(['OPENROUTER_API_KEY', 'STRIPE_API', 'STRIPE_SECRET_KEY', 'STRIPE_PRICE_ID', 'STRIPE_WEBHOOK_SECRET', 'ALLOWANCE_MICROS', 'MODEL_API'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const compiled = readFileSync(createRequire(import.meta.url).resolve('@open-spaced-repetition/binding-wasm32-wasip1/wasm.wasm'));
  const options = (code) => convertV4MiniflareOptions({
    name: 'scry', modules: [{ type: 'ESModule', path: 'scry.mjs', contents: code }, { type: 'CompiledWasm', path: 'fit.wasm', contents: compiled }], compatibilityDate: '2026-12-01', port, host: '127.0.0.1', resourcePersistencePath: join(state, 'data'), log: new Log(quiet ? LogLevel.ERROR : LogLevel.WARN),
    d1Databases: { DB: 'scry' }, r2Buckets: { FILES: 'scry' }, queueProducers: { JOBS: 'jobs' }, queueConsumers: { jobs: { maxBatchSize: 5, maxBatchTimeout: 0, maxRetries: 2 } },
    bindings: { LOCAL: '1', MOUNTS: mounts, VAPID_SUBJECT: 'https://scry.mistystep.io', ...secrets(state), ...pass, ...env },
    ...(assets ? { assets: { directory: assets, binding: 'ASSETS', routerConfig: { invoke_user_worker_ahead_of_assets: true, has_user_worker: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } } } : {}),
  });
  const mf = new Miniflare(options(script)); await mf.ready;
  await migrate(await mf.getD1Database('DB'));
  if (!existsSync(join(state, 'data'))) { await mf.dispose(); throw new Error(`Nothing would be saved: ${join(state, 'data')} was not created. Check the persistence option of this Miniflare version.`); }
  const clock = setInterval(async () => { try { await (await mf.getWorker()).scheduled({ cron: '* * * * *' }); } catch (e) { console.error('clock', e.message); } }, 60_000);
  return { mf, db: () => mf.getD1Database('DB'), files: () => mf.getR2Bucket('FILES'), reload: (code) => mf.setOptions(options(code)), stop: async () => { clearInterval(clock); await mf.dispose(); } };
}
