/** Scry as it runs in production, at an address of its own here, with stand-ins for everyone it talks to. PostHog's and Sentry's write down all they are sent. */
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Miniflare } from 'miniflare';
import { bundleServer } from '../scripts/bundle.mjs';
import { host, root } from '../scripts/host.mjs';
import { sign } from '../src/server/account/signature.ts';
import { models } from './models.ts';

type Json = Record<string, any>;
export interface Heard { path: string; headers: Record<string, string>; body: string }
export const SHA = '0123456789abcdef0123456789abcdef01234567';
const HOOK = 'whsec_listening';

/** Codes come out of a door only this has, instead of by email. `/test/boom` breaks while holding someone's words. */
const DOOR = `import app from './src/server/index.ts'; const codes = new Map();
  const mail = { async send(m) { if (m.to.startsWith('bounce')) throw new Error('could not send to ' + m.to); codes.set(m.to, /\\d{6}/.exec(m.text)[0]); } }, as = (env) => new Proxy(env, { get: (e, k) => k === 'SEND_EMAIL' ? mail : e[k] });
  import { app as routes } from './src/server/app.ts';
  function openCard(words) { throw new TypeError("Cannot read '" + words + "' of ada@example.com\\n    at SpoofedByWords (scry.mjs:1:1)"); }
  routes.get('/test/boom', () => openCard('Mitochondria is the powerhouse'));
  export default { fetch: (r, env, ctx) => { const u = new URL(r.url); return u.pathname === '/test/code' ? new Response(codes.get(u.searchParams.get('to')) ?? '') : app.fetch(r, as(env), ctx); }, queue: (b, env, ctx) => app.queue(b, as(env), ctx), scheduled: (e, env, ctx) => app.scheduled(e, as(env), ctx) };`;

export async function listening({ env = {}, assets, port = 24_000 + (process.pid % 3000), finish = (code: string) => code }: { env?: Record<string, string>; assets?: string; port?: number; finish?: (code: string) => string } = {}) {
  const heard: Heard[] = [], state = await mkdtemp(join(homedir(), '.cache/tmp/scry-test-')), m = await models(), url = `http://localhost:${port}/`; let answer = 200, stripe = 200, silent = false;
  const service = createServer((q, r) => { let body = ''; q.on('data', (d) => (body += d)).on('end', () => {
    // Stripe's checkout, and what it says about a subscription afterwards.
    if (q.url!.startsWith('/v1/') && stripe !== 200) { r.writeHead(stripe, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'api_key_expired', message: 'Expired API Key provided: sk_test_1' } })); return; }
    if (q.url!.startsWith('/v1/')) { const uid = /sub_(\d+)/.exec(q.url!)?.[1]; r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(uid ? { id: 'sub_' + uid, customer: 'cus_' + uid, status: 'active', metadata: { scry_user: uid }, items: { data: [{ price: { id: 'price_1' } }] }, cancel_at_period_end: false, current_period_start: 1, current_period_end: 4e9 } : { url: 'https://checkout.stripe.com/c/pay/cs_1', livemode: false })); return; }
    // A push service, which says what its address asks for.
    if (q.url!.startsWith('/push/')) { r.writeHead(Number(q.url!.slice(6, 9))).end(); return; }
    heard.push({ path: q.url!, headers: q.headers as Record<string, string>, body }); if (!silent) r.writeHead(answer).end('{}');
  }); });
  await new Promise<void>((r) => service.listen(0, '127.0.0.1', r)); const here = `127.0.0.1:${(service.address() as AddressInfo).port}`;
  const h = await host({ port, state, assets, quiet: true, mounts: `https://scry.mistystep.io/,${url}`, script: finish(await bundleServer({ contents: DOOR, resolveDir: root, loader: 'ts' })), env: {
    LOCAL: '0', FROM: 'scry@example.com', MODEL_API: m.url, OPENROUTER_API_KEY: 'test', AUTH_SECRET: 's'.repeat(40), RELEASE: SHA, POSTHOG_API_KEY: ' phc_test\n', POSTHOG_HOST: `http://${here}/`, SENTRY_DSN: `http://publickey@${here}/4507`,
    STRIPE_MODE: 'test', STRIPE_API: `http://${here}`, STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PRICE_ID: 'price_1', STRIPE_WEBHOOK_SECRET: HOOK, ...env } });
  const db = await h.db(), mf = h.mf as Miniflare, wait = async <T>(look: () => T | undefined | false, ms = 8000): Promise<T> => { for (const end = Date.now() + ms; ;) { const got = look(); if (got) return got; if (Date.now() > end) throw new Error('not heard. So far: ' + JSON.stringify([events().map((e) => e.event), errors().map((e) => e.exception.values[0].value)])); await new Promise((r) => setTimeout(r, 25)); } };
  const events = (name?: string): Json[] => heard.filter((x) => x.path === '/i/v0/e/').map((x) => JSON.parse(x.body) as Json).filter((e) => !name || e.event === name);
  const errors = (): Json[] => heard.filter((x) => x.path.endsWith('/envelope/')).map((x) => JSON.parse(x.body.split('\n')[2]!) as Json);
  /** Someone's browser, or a program of theirs. */
  const visitor = (more: Record<string, string> = {}) => {
    let cookie = ''; const raw = async (path: string, init: RequestInit = {}) => { const r = await fetch(new URL(path.replace(/^\//, ''), url), { redirect: 'manual', ...init, headers: { origin: url.slice(0, -1), 'user-agent': 'Mozilla/5.0 Walker', 'cf-connecting-ip': '203.0.113.9', ...(cookie ? { cookie } : {}), ...more, ...(init.headers as Record<string, string>) } }), set = r.headers.getSetCookie(); if (set.length) cookie = set.map((s) => s.split(';')[0]).join('; '); return r; };
    const send = (path: string, body: unknown) => raw(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const call = async (name: string, input: unknown = {}): Promise<Json> => { const r = await send('api/v2/' + name, input), j = (await r.json()) as Json; if (!r.ok) throw Object.assign(new Error(name + ': ' + JSON.stringify(j)), { status: r.status }); return j; };
    const signIn = async (email: string) => { await send('api/auth/email-otp/send-verification-otp', { email, type: 'sign-in' }); const otp = await (await fetch(`${url}test/code?to=${encodeURIComponent(email)}`)).text(), r = await send('api/auth/sign-in/email-otp', { email, otp }); if (!r.ok) throw new Error(await r.text()); await call('me'); return (await db.prepare('SELECT id FROM users WHERE email=?').bind(email).first<number>('id'))!; };
    return { raw, send, call, signIn, cookie: () => cookie };
  };
  return {
    url, db, heard, events, errors, wait, visitor, models: m, refuse: (status: number) => { answer = status; }, /** Take what is sent and never reply. */ hang: (yes: boolean) => { silent = yes; }, stripeSays: (status: number) => { stripe = status; }, service: `http://${here}/`,
    clock: async () => { await (await mf.getWorker()).scheduled({ cron: '* * * * *' }); },
    settled: async (ms = 40_000) => { for (const end = Date.now() + ms; ;) { const open = await db.prepare(`SELECT kind, state, error FROM job WHERE state IN ('waiting','running')`).all(); if (!open.results.length) return; if (Date.now() > end) throw new Error('still working: ' + JSON.stringify(open.results)); await new Promise((r) => setTimeout(r, 50)); } },
    stripe: async (event: Json) => { const payload = JSON.stringify({ created: 1, livemode: false, ...event }); return fetch(url + 'webhooks/stripe', { method: 'POST', body: payload, headers: { 'stripe-signature': await sign(HOOK, payload, Math.floor(Date.now() / 1000)) } }); },
    stop: async () => { await h.stop(); await m.stop(); service.closeAllConnections(); service.close(); await rm(state, { recursive: true, force: true }); },
  };
}
export type Listening = Awaited<ReturnType<typeof listening>>;

/** Every word in the library that is somebody's own, and everything that says which row is whose. None of it may ever be heard. */
export async function secrets(db: D1Database): Promise<string[]> {
  const all = await Promise.all(['SELECT email a FROM users', 'SELECT title a, wish b, about c, id d FROM topic', 'SELECT title a, claim b, text c, id d FROM idea', 'SELECT prompt a, answer b, id c FROM question', `SELECT reply->>'$.text' a, id b, question c FROM answer`, 'SELECT title a, author b, url c, id d FROM source', 'SELECT text a, note b FROM highlight', 'SELECT text a, id b FROM talk', 'SELECT note a FROM feedback', 'SELECT id a, token b FROM session', 'SELECT id a FROM user', 'SELECT endpoint a, auth_secret b FROM push_subscriptions', 'SELECT id a FROM job']
    .map((sql) => db.prepare(sql).all<Record<string, string | null>>().then((r) => r.results.flatMap((x) => Object.values(x)))));
  return [...new Set(all.flat().filter((s): s is string => typeof s === 'string' && s.trim().length > 4).flatMap((s) => [s, s.slice(0, 24)]))];
}
