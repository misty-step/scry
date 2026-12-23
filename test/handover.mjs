// The swap, practised from end to end on this machine: the first version itself signs people in, scripts/release/swap.mjs hands its database over, and the
// new version, built as production gets it, has to know them. Both answer to https://scry.mistystep.io without either being on the internet.
//   V1_MODULES=<node_modules with better-auth, @better-auth/passkey, hono, zod and manaburn> node test/handover.mjs <folder of the first version's edge/>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { root } from '../scripts/host.mjs';

const edge = resolve(process.argv[2] ?? ''), HOME = 'https://scry.mistystep.io/', ORIGIN = HOME.slice(0, -1), SECRET = randomBytes(32).toString('base64url');
if (!process.argv[2] || !existsSync(join(edge, 'src/auth.ts')) || !process.env.V1_MODULES) { console.error('V1_MODULES=<node_modules> node test/handover.mjs <folder of the first version\'s edge/>'); process.exit(64); }
const dir = mkdtempSync(join(homedir(), '.cache/tmp/scry-handover-')), said = (what) => console.log('ok  ' + what);
process.env.SCRY_RELEASES = join(dir, 'releases');
const { place } = await import('../scripts/release/cloudflare.mjs'), at = place('production', { local: dir }), id = at.config.d1_databases[0].database_id;

/** Post, kept instead of sent. It takes what Cloudflare's own binding takes. */
const POST = `import { WorkerEntrypoint } from 'cloudflare:workers'; const sent = [];
export class Post extends WorkerEntrypoint { async send(m) { if (!m.from?.email || !m.to || !m.subject || !m.text) throw new Error('not a letter'); sent.push(m); return { messageId: String(sent.length) }; } }
export default { fetch: () => Response.json(sent) };`;
async function up(name, modules, bindings, files) {
  const mf = new Miniflare(convertV4MiniflareOptions({ resourcePersistencePath: join(dir, '.wrangler/state/v3'), log: new Log(LogLevel.ERROR), workers: [
    { name, modules, compatibilityDate: '2026-12-01', compatibilityFlags: name === 'first' ? ['nodejs_compat'] : [], d1Databases: { DB: id }, r2Buckets: { [name === 'first' ? 'BUCKET' : 'FILES']: 'scry-prod-cf' }, bindings, serviceBindings: { SEND_EMAIL: { name: 'post', entrypoint: 'Post' } }, ...(name === 'first' ? {} : { queueProducers: { JOBS: 'jobs' }, queueConsumers: { jobs: { maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 2 } } }), ...(files ? { assets: { directory: files, binding: 'ASSETS', routerConfig: { invoke_user_worker_ahead_of_assets: true, has_user_worker: true }, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none' } } } : {}) },
    { name: 'post', modules: [{ type: 'ESModule', path: 'post.mjs', contents: POST }], compatibilityDate: '2026-12-01' },
  ] })); await mf.ready;
  const post = await mf.getWorker('post');
  return { mf, stop: () => mf.dispose(), letters: async () => (await post.fetch('https://post/')).json(), db: () => mf.getD1Database('DB'), ask: (path, { cookie, body, method, ...headers } = {}) => mf.dispatchFetch(new URL(path, HOME), { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual', headers: { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.' + (1 + Math.floor(Math.random() * 250)), ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }) };
}
const jar = (r, had = '') => [...new Map([...had.split('; ').filter(Boolean), ...r.headers.getSetCookie().map((c) => c.split(';')[0])].map((c) => [c.slice(0, c.indexOf('=')), c]))].map(([, c]) => c).join('; ');
const ok = async (r, what) => { const text = await r.text(); assert.ok(r.ok, `${what}: ${r.status} ${text.slice(0, 300)}`); return text ? JSON.parse(text) : null; };

/** A passkey, as a phone keeps one. */
function phone() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = publicKey.export({ format: 'jwk' }), key = randomBytes(16), sha = (x) => createHash('sha256').update(x).digest(), rp = sha('scry.mistystep.io'); let count = 0;
  const head = (n, major) => (n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]));
  const cbor = (v) => (typeof v === 'number' ? (v >= 0 ? head(v, 0) : head(-1 - v, 1)) : typeof v === 'string' ? Buffer.concat([head(Buffer.byteLength(v), 3), Buffer.from(v)]) : Buffer.isBuffer(v) ? Buffer.concat([head(v.length, 2), v]) : Buffer.concat([head(v.size, 5), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]));
  const client = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false })), data = (flags) => Buffer.concat([rp, Buffer.from([flags]), Buffer.from([0, 0, 0, ++count])]);
  const base = { id: key.toString('base64url'), rawId: key.toString('base64url'), type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform' };
  return {
    make: ({ challenge }) => { const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]])), auth = Buffer.concat([data(0x45), Buffer.alloc(16), Buffer.from([0, key.length]), key, cose]); return { ...base, response: { clientDataJSON: client('webauthn.create', challenge).toString('base64url'), attestationObject: cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]])).toString('base64url'), transports: ['internal'] } }; },
    use: ({ challenge }) => { const auth = data(0x05), said = client('webauthn.get', challenge); return { ...base, response: { clientDataJSON: said.toString('base64url'), authenticatorData: auth.toString('base64url'), signature: createSign('sha256').update(Buffer.concat([auth, sha(said)])).sign(privateKey).toString('base64url') } }; },
  };
}

let v1, v2;
try {
  // ── The first version, as it runs today ──
  for (const f of ['migration/schema.sql', 'auth.sql', 'migration/readwise.sql', 'migration/reader.sql']) at.apply(join(edge, f));
  const old = await build({ entryPoints: [join(edge, 'src/index.ts')], bundle: true, write: false, format: 'esm', platform: 'node', target: 'es2024', conditions: ['workerd', 'worker', 'browser'], external: ['cloudflare:*', 'node:*'], nodePaths: [resolve(process.env.V1_MODULES)], loader: { '.html': 'text' }, logLevel: 'error' });
  const first = () => up('first', [{ type: 'ESModule', path: 'first.mjs', contents: old.outputFiles[0].text }], { PREVIEW: '0', ORIGIN, FROM: 'scry@forms.mistystep.io', AUTH_SECRET: SECRET }); v1 = await first();
  const link = async (email) => { const had = (await v1.letters()).length; await ok(await v1.ask('/api/auth/sign-in/magic-link', { body: { email, callbackURL: '/study', errorCallbackURL: '/signin' } }), 'asking for a link'); const [letter] = (await v1.letters()).slice(had); assert.equal(letter.to, email); return /https:\S+/.exec(letter.text)[0]; };
  const signedIn = async (email) => { const r = await v1.ask(await link(email)); assert.equal(r.status, 302); return jar(r); };
  const ada = await signedIn('ada@example.test'); assert.match(ada, /^__Secure-better-auth\.session_token=/); assert.equal((await v1.ask('/api/settings', { cookie: ada })).status, 200); said('the first version signed Ada in with a link');
  const bo = await signedIn('bo@example.test'); assert.equal((await v1.ask('/api/settings', { cookie: bo })).status, 200);
  const device = phone(), wanted = await v1.ask('/api/auth/passkey/generate-register-options', { cookie: ada }), begun = jar(wanted, ada); await ok(await v1.ask('/api/auth/passkey/verify-registration', { cookie: begun, body: { response: device.make(await ok(wanted, 'passkey options')), name: 'Phone' } }), 'saving a passkey'); said('and saved a passkey on her phone');
  await ok(await v1.ask('/api/v1/items', { cookie: ada, body: { items: [{ question: 'Capital of Peru?', answer: 'Lima', idea: 'Capitals' }] } }), 'adding a card');
  const { key: token } = await ok(await v1.ask('/api/keys', { cookie: ada, body: { name: 'laptop', can_add: true } }), 'making a key'); assert.match(token ?? '', /^scry_/); assert.equal((await v1.ask('/api/v1/stats', { authorization: 'Bearer ' + token })).status, 200); said('she has a card, and a key for her laptop');
  const [unopened, stranger] = [await link('bo@example.test'), await link('cy@example.test')]; await v1.stop(); v1 = null;

  // ── The day ──
  const swap = (...args) => { const r = spawnSync(process.execPath, [join(root, 'scripts/release/swap.mjs'), '--local', dir, ...args], { encoding: 'utf8', env: process.env }); assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
  const before = at.ask('SELECT (SELECT COUNT(*) FROM session) s,(SELECT COUNT(*) FROM passkey) p,(SELECT COUNT(*) FROM items) i')[0]; process.stdout.write(swap('--go').replace(/^/gm, '    '));
  assert.deepEqual(at.ask('SELECT (SELECT COUNT(*) FROM session) s,(SELECT COUNT(*) FROM passkey) p,(SELECT COUNT(*) FROM items) i')[0], before);
  assert.match(swap('--step', 'move'), /\b0 rows written/); said('handing over once more changes nothing');

  // ── Between the database and the deploy, and back again ──
  const oldWorks = async (cookie, what) => { const get = async (p) => ok(await v1.ask(p, { cookie }), what + ' ' + p); assert.equal((await get('/api/settings')).email, 'ada@example.test'); assert.ok(JSON.stringify(await get('/api/v1/items')).includes('Peru')); await get('/api/v1/due'); await get('/api/v1/export'); assert.equal((await v1.ask('/study', { cookie })).status, 200); };
  v1 = await first(); await oldWorks(ada, 'with the new tables there'); await ok(await v1.ask('/api/v1/items', { cookie: ada, body: { items: [{ question: 'Capital of Chile?', answer: 'Santiago', idea: 'Capitals' }] } }), 'one more card'); await v1.stop(); v1 = null;
  assert.match(swap('--step', 'last-look'), /[1-9]\d* rows written/); said('the first version goes on working beside the new tables, and a card added there meanwhile is carried over too');

  // ── The new version, as production gets it ──
  const file = (n) => readFileSync(join(root, 'dist/release', n)), { LOCAL, MOUNTS, FROM } = at.config.vars; assert.equal(LOCAL, '0');
  const second = () => up('second', [{ type: 'ESModule', path: 'server.js', contents: file('server.js').toString() }, { type: 'CompiledWasm', path: 'fit.wasm', contents: file('fit.wasm') }], { LOCAL, MOUNTS, FROM, AUTH_SECRET: SECRET, VAPID_SUBJECT: 'https://example.test' }, join(root, 'dist/web')); v2 = await second();
  const as = (cookie, name, input = {}) => v2.ask('/api/v2/' + name, { cookie, body: input }).then((r) => ok(r, name)), health = await ok(await v2.ask('/healthz'), 'healthz'); assert.deepEqual([health.ok, health.local, health.mail, health.stripe], [true, false, 'ready', 'off']);
  const me = await as(ada, 'me'); assert.equal(me.email, 'ada@example.test'); said('Ada is still signed in: the cookie the first version gave her opens the new one'); assert.equal((await as(bo, 'me')).email, 'bo@example.test');
  assert.ok(JSON.stringify(await as(ada, 'library')).includes('Capitals')); assert.ok(JSON.stringify(await as(ada, 'library')).includes('Chile')); said('her topic is there, with both cards');
  const renewed = await v2.ask('/api/auth/get-session', { cookie: ada }), set = renewed.headers.getSetCookie().join(); assert.equal((await renewed.json()).user.email, 'ada@example.test'); if (set) assert.match(set, /__Secure-better-auth\.session_token=.*Path=\//);
  for (const [who, url] of [['bo@example.test', unopened], ['cy@example.test', stranger]]) {
    const r = await v2.ask(url); assert.equal(r.status, 302); assert.equal(new URL(r.headers.get('location'), HOME).pathname, '/study'); assert.equal((await as(jar(r), 'me')).email, who); assert.match((await v2.ask(url)).headers.get('location'), /signin\?error=INVALID_TOKEN/);
  } said('a link the first version sent, not opened until now, lets its owner in, once, and someone new as well'); assert.equal(at.ask ? (await (await v2.db()).prepare(`SELECT COUNT(*) n FROM users WHERE email='bo@example.test'`).first('n')) : 1, 1);
  const options = await v2.ask('/api/auth/passkey/generate-authenticate-options'), held = jar(options), entered = await v2.ask('/api/auth/passkey/verify-authentication', { cookie: held, body: { response: device.use(await ok(options, 'passkey options')) } }); await ok(entered.clone(), 'signing in with the passkey'); assert.equal((await as(jar(entered), 'me')).email, 'ada@example.test'); said('her passkey still opens it');
  assert.equal((await v2.ask('/api/v1/stats', { authorization: 'Bearer ' + token })).status, 200); assert.equal((await v2.ask('/api/v2/library', { authorization: 'Bearer ' + token, body: {} })).status, 200); said('her laptop’s key still works');
  const had = (await v2.letters()).length; await ok(await v2.ask('/api/auth/email-otp/send-verification-otp', { body: { email: 'ada@example.test', type: 'sign-in' } }), 'asking for a code'); const [letter] = (await v2.letters()).slice(had), code = /\d{6}/.exec(letter.subject)[0], coded = await v2.ask('/api/auth/sign-in/email-otp', { body: { email: 'ada@example.test', otp: code } }); await ok(coded.clone(), 'the code'); assert.equal((await as(jar(coded), 'me')).email, 'ada@example.test'); said('a code sent by email lets her in');
  await ok(await v2.ask('/api/auth/sign-out', { cookie: ada, body: {} }), 'signing out'); assert.equal((await v2.ask('/api/v2/me', { cookie: ada, body: {} })).status, 401); said('and signing out ends the old session');
  for (const p of ['/study', '/library', '/topics', '/create', '/queue', '/removed', '/progress', '/settings', '/signin']) assert.equal((await v2.ask(p)).status, 200, p); assert.equal((await v2.ask('/billing')).status, 302); said('every address of the first version opens');

  // ── Back to the first version for some days, and forward again ──
  // Before that Ada studies here, and whatever is made here gets a number from tools that speak the first version's way.
  const again = jar(coded), { starters } = await as(again, 'starters'), number = (n) => `(SELECT id FROM v1_number WHERE kind='card' AND n=${n})`, memory = (n) => at.ask(`SELECT m.reps, m.due, m.at FROM memory m WHERE m.idea=${number(n)}`)[0], listing = async () => (await ok(await v2.ask('/api/v1/items', { authorization: 'Bearer ' + token }), 'items')).items;
  await as(again, 'start_with', { slug: starters[0].slug }); assert.ok((await listing()).some((i) => i.id >= 1e9)); const peru = await as(again, 'idea', { id: await (await v2.db()).prepare(`SELECT id FROM v1_number WHERE kind='card' AND n=1`).first('id') });
  assert.equal((await as(again, 'answer', { question: peru.questions[0].id, reply: { text: 'Lima', how: 'typed' }, because: 'more', key: 'here' })).outcome, 'right');
  await v2.stop(); v2 = null; const here = memory(1); assert.equal(here.reps, 1); v1 = await first(); await oldWorks(again, 'after going back'); said('going back works: the first version knows someone who signed in with the new one, and has her cards');
  await new Promise((r) => setTimeout(r, 1100)); await ok(await v1.ask('/api/v1/items', { cookie: again, body: { items: [{ question: 'Capital of Ghana?', answer: 'Accra', idea: 'Capitals' }] } }), 'a card after going back');
  for (const card_id of [1, 2]) await ok(await v1.ask('/api/v1/study/reviews', { authorization: 'Bearer ' + token, body: { card_id, grade: 'almost', response_text: 'close enough', idempotency_key: 'back-' + card_id } }), 'a review after going back');
  await v1.stop(); v1 = null; swap('--again'); process.stdout.write(swap('--go').replace(/^/gm, '    ')); assert.match(swap('--step', 'move'), /\b0 rows written/);
  const [both, there] = [memory(1), memory(2)], due = at.ask('SELECT due_at FROM items WHERE id=2')[0].due_at; assert.ok(both.reps >= here.reps); assert.deepEqual([there.reps, there.due], [1, due * 1000]); assert.equal(at.ask(`SELECT COUNT(*) n FROM answer WHERE idea=${number(1)}`)[0].n, 2);
  v2 = await second(); assert.ok(JSON.stringify(await listing()).includes('Ghana')); const past = await as(again, 'history', { idea: peru.id, limit: 9 }); assert.deepEqual(past.answers.map((a) => a.outcome), ['close', 'right']); said('coming forward again brings what she added and answered meanwhile, and what she had answered in both counts as both');

  await as(jar(coded), 'delete_account', { email: 'ada@example.test' }); assert.equal(await (await v2.db()).prepare(`SELECT COUNT(*) n FROM items i LEFT JOIN users u ON u.id=i.user_id WHERE u.id IS NULL`).first('n'), 0); assert.equal(await (await v2.db()).prepare('SELECT COUNT(*) n FROM items').first('n'), 0); said('leaving for good also empties the old tables');
  await v2.stop(); v2 = null;
} finally { await v1?.stop(); await v2?.stop(); rmSync(dir, { recursive: true, force: true }); }
