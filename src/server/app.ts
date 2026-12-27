import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import * as account from './account/routes.ts';
import { agentOf, identity, learnerOf, mountOf, originAllowed } from './account/auth.ts';
import { localCode } from './account/mail.ts';
import { stripeMode } from './account/stripe.ts';
import { nearest } from './agents/catalog.ts';
import * as agents from './agents/routes.ts';
import * as bring from './bring/routes.ts';
import { after, count, opened, welcome } from './counts.ts';
import { Fault, isAgent, type Ctx, type Env } from './env.ts';
import { health } from './health.ts';
import * as make from './make/routes.ts';
import { allowance } from './models/meter.ts';
import { lost, type Op } from './ops/define.ts';
import { ops } from './ops/index.ts';
import * as talk from './talk/routes.ts';
import { capture, counting, fromBrowser, knows, report, reporting, room } from './telemetry.ts';

export type App = { Bindings: Env; Variables: { /** This reply is the app itself. */ app?: true; /** What broke, though the reply says so in words of its own. */ broke?: unknown } };
export type Web = Context<App>;

const zone = (tz: string, request: Request) => (tz && tz !== 'UTC' ? tz : request.headers.get('x-scry-tz') || 'UTC');

/** Who is asking. A bearer token is an agent; a session cookie is the person. */
export async function who(c: Web): Promise<Ctx & { writes: boolean }> {
  const env = c.env, request = c.req.raw, mount = mountOf(env, request), bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  // On someone's own machine a request may say what time it is, so a month of reviews can be checked in a minute.
  const now = (env.LOCAL === '1' && Number(request.headers.get('x-scry-now'))) || Date.now(), base = { env, db: env.DB, now, home: mount.href, asked: request.headers, later: (p: Promise<unknown>) => c.executionCtx.waitUntil(p.catch((e) => { console.error('later', e); return report(env, e, { route: 'later', part: 'request' }); })) };
  if (bearer) {
    const a = await agentOf(env, bearer);
    if (!a) throw new Fault('signed_out', 'That token does not work.', 'Make a new one in Settings, then Agents.');
    return { ...base, owner: a.id, email: a.email, tz: zone(a.tz, request), actor: 'agent:' + a.name, writes: a.writes };
  }
  // Only with someone's cookie can another page send what they never meant. A program that has none is told to sign in.
  if (request.headers.has('cookie') && request.method !== 'GET' && request.method !== 'HEAD' && !originAllowed(env, request.headers.get('origin'))) throw new Fault('read_only', 'That request came from somewhere else.');
  const p = await learnerOf(env, mount, request.headers, welcome(c));
  if (!p) throw new Fault('signed_out', 'You are signed out.', 'Sign in, or send a token as "Authorization: Bearer scry_…".');
  return { ...base, owner: p.id, email: p.email, tz: zone(p.tz, request), actor: 'you', writes: true };
}

/** Run one operation for whoever is asking. REST, MCP, the conversation and tests all come through here. */
export async function run(ctx: Ctx & { writes?: boolean }, name: string, input: unknown): Promise<unknown> {
  const found = (ops as unknown as Record<string, Op>)[name];
  if (!found) throw new Fault('not_found', `There is no operation called ${name}.`, `They are: ${Object.keys(ops).join(', ')}.`);
  if (found.reach === 'app' && ctx.actor !== 'you') throw new Fault('read_only', 'Only the person can do this, in the app.');
  if (found.writes && ctx.writes === false) throw new Fault('read_only', 'This token can read but not write.', 'Make one that can write in Settings, then Agents.');
  const parsed = found.input.safeParse(input ?? {});
  if (!parsed.success) throw new Fault('bad_input', parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('. '), `See /api/v2/${name}?describe for what it takes.`);
  // The app is built against these shapes. An agent writes from memory, and has to hear which of its fields nobody took.
  const [odd] = isAgent(ctx) ? lost(input, parsed.data) : [];
  if (odd) { const meant = nearest(odd.name, odd.beside); throw new Fault('bad_input', `${odd.at}: there is no such field.`, `${meant ? `Did you mean ${meant}? ` : ''}Nothing was done. See /api/v2/${name}?describe for what it takes.`); }
  if (!found.free && !(await allowance(ctx)).open) throw new Fault('plan', 'Your plan has ended.', 'Everything you have can still be exported. Open Settings, then Plan, to go on studying.');
  const out = await found.run(ctx, parsed.data);
  if (counting(ctx.env)) ctx.later(count(ctx, name, parsed.data as Record<string, unknown>, out));
  return out;
}

export const app = new Hono<App>({ strict: false });
app.onError((e, c) => {
  if (e instanceof Fault) return c.json({ error: { code: e.code, message: e.message, fix: e.fix } }, e.status);
  // A malformed reply from the sample judge can include the visitor's words in a parse error.
  console.error(c.req.method, c.req.path, /^\/api\/sample\/?$/.test(c.req.path) ? e.name : e.stack ?? e);
  return c.json({ error: { code: 'broken', message: 'Something broke on our side.', fix: 'Try again. If it keeps happening, tell us from Settings.' } }, 500);
});
app.use('*', async (c, next) => { await next(); c.header('X-Content-Type-Options', 'nosniff'); c.header('Referrer-Policy', 'same-origin'); after(c); });

app.on('GET', ['/healthz', '/api/health'], async (c) => { const { status, body } = await health(c.env); return c.json(body, status, { 'cache-control': 'no-store' }); });
/** What the browser tells us about itself: that something broke, and which page someone went to. Small, not too often, and only from our own pages. */
const fromHere = (c: Web, kind: string, most: number) => (originAllowed(c.env, c.req.header('origin') ?? null) ? (room(`${kind}:${c.req.header('cf-connecting-ip') ?? ''}`, most) && room(kind, most * 12) ? null : 429) : 403);
app.post('/api/client-error', bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.body(null, 413) }), async (c) => {
  const no = fromHere(c, 'error', 5); if (no) return c.body(null, no);
  const said = await c.req.json().catch(() => null); if (!said || typeof said !== 'object' || Array.isArray(said)) throw new Fault('bad_input', 'Send the error report as a JSON object.');
  if (reporting(c.env)) c.executionCtx.waitUntil(capture(c.env, fromBrowser(said))); return c.body(null, 204);
});
app.post('/api/opened', bodyLimit({ maxSize: 512, onError: (c) => c.body(null, 413) }), async (c) => {
  const no = fromHere(c, 'opened', 120); if (no) return c.body(null, no);
  const path = await c.req.text(); if (counting(c.env)) c.executionCtx.waitUntil(opened(c, path)); return c.body(null, 204);
});
app.get('/api/local/code', (c) => { if (c.env.LOCAL !== '1') return c.notFound(); return c.json({ code: localCode(c.req.query('email') ?? '') }); });
app.all('/api/auth/*', (c) => identity(c.env, mountOf(c.env, c.req.raw), (e) => c.set('broke', e)).handler(c.req.raw));

/** The API describes itself: what there is, and what each takes. */
const describe = (o: Op) => ({ name: o.name, summary: o.summary, detail: o.detail ?? '', writes: o.writes, input: z.toJSONSchema(o.input, { io: 'input' }) });
app.get('/api/v2', (c) => c.json({ about: 'Send POST /api/v2/<name> with JSON. Reads also answer GET with ?input=<json>. Authorize with "Bearer scry_…".', operations: Object.values(ops as unknown as Record<string, Op>).filter((o) => o.reach !== 'app').map((o) => ({ name: o.name, summary: o.summary, writes: o.writes })) }));
make.routes(app); talk.routes(app); account.routes(app); agents.routes(app); bring.routes(app);
/** Parse JSON sent to an operation, turning malformed syntax into 400 bad_input instead of 500 broken. */
function parseInput(raw: string, where: string): unknown {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Fault('bad_input', `${where} must be a JSON object.`, 'Send a JSON object like {}.');
    return parsed;
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw new Fault('bad_input', `${where} is not valid JSON.`, 'Send a valid JSON object.');
  }
}
app.get('/api/v2/:op', async (c) => {
  const o = (ops as unknown as Record<string, Op>)[c.req.param('op')];
  if (!o) throw new Fault('not_found', 'There is no such operation.', 'GET /api/v2 lists them.');
  if (o.writes || c.req.query('describe') !== undefined) return c.json(describe(o));
  const { input, ...query } = c.req.query();
  return c.json(await run(await who(c), o.name, input !== undefined ? parseInput(input, 'The input query parameter') : Object.fromEntries(Object.entries(query).map(([k, v = '']) => [k, /^(true|false|-?\d+(\.\d+)?)$/.test(v) ? JSON.parse(v) : v]))) as object);
});
app.post('/api/v2/:op', async (c) => c.json(await run(await who(c), c.req.param('op'), parseInput(await c.req.text(), 'The request body')) as object));

/**
 * What the app's page may load and run: our own files and nothing else, so that nothing hidden in a deck, a web page or a model's answer
 * can run in it. `word` is new for every page. The app puts it on the scripts of a plaything, whose frame can reach neither the page nor the network.
 */
const policy = (word: string) => ["default-src 'self'", `script-src 'self' 'nonce-${word}'`, "style-src 'self' 'unsafe-inline'", "connect-src 'self' blob:", "img-src 'self' blob: data:", "media-src 'self' blob: data:", "font-src 'self' data:", 'frame-src https://www.youtube-nocookie.com', "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

/** Something shared from another app before the service worker was there to take it: its words at least go into the box. */
app.post('/share', async (c) => {
  const f = await c.req.formData().catch(() => new FormData()), word = (name: string) => { const v = f.get(name); return typeof v === 'string' ? v.trim() : ''; }, text = word('text'), link = word('url');
  return c.redirect(new URL('library?add=' + encodeURIComponent(([text, text.includes(link) ? '' : link].filter(Boolean).join('\n') || word('title')).slice(0, 2000)), mountOf(c.env, c.req.raw)).href, 303);
});

app.notFound(async (c) => {
  const { path, method } = c.req;
  if (/^\/(api|mcp|webhooks|media|speech)(\/|$)/.test(path) || method !== 'GET' || !c.env.ASSETS) return c.json({ error: { code: 'not_found', message: 'There is nothing here.', fix: 'GET /api/v2 lists what there is.' } }, 404);
  // Let the asset binding revalidate bundles without forwarding cookies or conditioning the app shell.
  const bundle = path.startsWith('/assets/'), tag = bundle && c.req.header('if-none-match');
  const file = await c.env.ASSETS.fetch(new Request(c.req.url, tag ? { headers: { 'if-none-match': tag } } : {}));
  if ((file.status === 200 || file.status === 304) && !/\.html?$|\/$/.test(path)) {
    const headers = new Headers(file.headers);
    headers.set('cache-control', bundle ? 'public, max-age=31536000, immutable' : 'no-cache');
    return new Response(file.body, { status: file.status, headers });
  }
  if (bundle) return c.text('This file belongs to another version.', 404, { 'cache-control': 'no-store' });
  // Everything else is the app. One build works at any address: the page says where it is mounted.
  const page = await (await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)))).text(), word = crypto.randomUUID();
  c.set('app', true); return c.html(page.replace('<head>', `<head><base href="${mountOf(c.env, c.req.raw).pathname}">`).replace('<script ', `<script nonce="${word}" `), 200, { 'cache-control': 'no-cache', 'content-security-policy': policy(word), 'x-robots-tag': 'noindex' });
});

knows([...app.routes.map((r) => r.path), ...Object.keys(ops)]);
