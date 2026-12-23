/**
 * MCP over HTTP. Nothing is remembered between two requests, so any request can be the first, and any copy of the server can answer it.
 * Two generations of clients are understood. Since 2026-07-28 each request says its version in `_meta` and in headers. Older ones shake
 * hands first (`initialize`); they are answered the same way and never notice that there is no session behind it.
 */
import { VERSION } from '../../shared/agents.ts';
import { who, type Web } from '../app.ts';
import { mountOf, originAllowed } from '../account/auth.ts';
import { Fault, type Env } from '../env.ts';
import { report } from '../telemetry.ts';
import { connected } from './connect/grants.ts';
import { challenge } from './connect/oauth.ts';
import { resourceOf } from './connect/page.ts';
import * as prompts from './prompts.ts';
import { listed as skillEntry, skill, URI } from './skill.ts';
import { call, isTool, tools, type Asking } from './tools.ts';
import { entry } from './catalog.ts';
import { APPS, canShow, picture, view, VIEW } from './view.ts';

const NOW = ['2026-07-28'], BEFORE = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'], META = 'io.modelcontextprotocol/', HOUR = 3_600_000;
const SKILLS = META + 'skills';

/** Read by the model before anything else, and sometimes the only thing it reads. */
const INSTRUCTIONS = `Scry holds what this person wants to know, and asks them about each idea just before they would forget it. Use it when they want to learn, study, be quizzed, remember something, or see what they know.

To quiz: \`study\` gives the next question. Ask it, wait, send their own words with \`answer\`, tell them how it went, then \`study\` again. One question at a time. Never answer for them, and never hint at the answer before \`answer\` has judged their attempt.

To add: \`add\` with their own words, and Scry writes the lessons and questions. \`write_topic\` when you write them yourself.

Before you quiz or write for the first time, read the resource ${URI}. It is short, and it is the difference between a good teacher and a flashcard. \`operations\` lists everything else, and \`run\` calls it.`;

const about = (home: string) => ({ name: 'scry', title: 'Scry', version: VERSION, description: 'Learn anything, and keep it.', websiteUrl: home, icons: [{ src: new URL('favicon.svg', home).href, mimeType: 'image/svg+xml', sizes: ['any'] }, { src: new URL('icon-192.png', home).href, mimeType: 'image/png', sizes: ['192x192'] }] });
const CAN = { tools: {}, prompts: {}, resources: {}, completions: {}, extensions: { [SKILLS]: {}, [APPS]: {} } };

/** An error the protocol has a number for. Whatever goes wrong inside a tool is a result instead, so that the model gets to read it. */
class Wrong extends Error { constructor(readonly code: number, message: string, readonly status: 400 | 401 | 403 | 404 | 405 = 400, readonly data?: unknown) { super(message); } }
const params = (say: string) => new Wrong(-32602, say);
interface Message { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, any>; result?: unknown; error?: unknown }

// ── What can be asked ────────────────────────────────────────────────────────

const SKILL_FILE = { uri: URI, name: 'scry', title: 'How to teach with Scry', description: 'How to quiz someone well, and how to write ideas, questions and lessons that last. Read it before doing either.', mimeType: 'text/markdown', annotations: { audience: ['assistant'], priority: 1 } };
/** What may be kept for a while, because it is the same for everyone. What the tools are depends on the connection, and a picture is someone's own. */
const SAME = new Set(['server/discover', 'tools/list', 'prompts/list', 'resources/list', 'resources/templates/list', 'resources/read', 'skills/list', 'skills/get']);
const kept = (method: string, p: Record<string, any>) => (!SAME.has(method) ? {} : method === 'resources/read' && ![URI, VIEW].includes(p.uri) ? { ttlMs: 0, cacheScope: 'private' } : { ttlMs: HOUR, cacheScope: method === 'tools/list' ? 'private' : 'public' });

async function answer(ctx: Asking, method: string, p: Record<string, any>): Promise<object> {
  switch (method) {
    case 'tools/list': return { tools: tools(ctx.writes) };
    case 'tools/call': {
      if (typeof p.name !== 'string' || !isTool(p.name)) throw params(`There is no tool called ${String(p.name)}. tools/list has them.`);
      if (p.arguments !== undefined && (typeof p.arguments !== 'object' || p.arguments === null || Array.isArray(p.arguments))) throw params('arguments has to be an object.');
      return call(ctx, p.name, p.arguments ?? {});
    }
    case 'prompts/list': return { prompts: prompts.listed() };
    case 'prompts/get': {
      const found = prompts.PROMPTS.find((x) => x.name === p.name); if (!found) throw params(`There is no prompt called ${String(p.name)}. prompts/list has them.`);
      const missing = found.arguments.find((a) => a.required && !p.arguments?.[a.name]); if (missing) throw params(`Say ${missing.name}: ${missing.description}`);
      return prompts.get(found, p.arguments ?? {});
    }
    case 'completion/complete': return { completion: { values: await complete(ctx, p), hasMore: false } };
    case 'resources/list': return { resources: [{ ...SKILL_FILE, size: new TextEncoder().encode(skill).length }] };
    case 'resources/templates/list': return { resourceTemplates: [] };
    case 'resources/read': {
      const found = p.uri === URI ? { uri: URI, mimeType: 'text/markdown', text: skill } : p.uri === VIEW ? view(ctx.home) : await picture(ctx, String(p.uri));
      if (!found) throw params(`There is no resource ${String(p.uri)}. resources/list has them.`); return { contents: [found] };
    }
    case 'skills/list': return { skills: [await skillEntry()] };
    case 'skills/get': if (p.uri !== URI) throw params(`There is no skill ${String(p.uri)}. skills/list has them.`); return { skill: await skillEntry() };
    default: throw new Wrong(-32601, `There is no method ${method}.`, 404);
  }
}
/** Topic names, while someone fills in which one they want to be quizzed on. */
async function complete(ctx: Asking, p: Record<string, any>): Promise<string[]> {
  if (p.ref?.name !== 'quiz' || p.argument?.name !== 'topic') return [];
  const typed = String(p.argument.value ?? '').toLowerCase(), { results } = await ctx.db.prepare('SELECT title FROM topic WHERE owner=? AND deleted_at=0 AND archived_at=0 ORDER BY position LIMIT 1000').bind(ctx.owner).all<{ title: string }>();
  return results.map((t) => t.title).filter((t) => t.toLowerCase().includes(typed)).slice(0, 100);
}

// ── Two generations ──────────────────────────────────────────────────────────

const decoded = (v: string) => { const m = /^=\?base64\?(.*)\?=$/.exec(v); if (!m) return v; try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0))); } catch { return v; } };
/** What the headers say has to be what the body says: something in between may have decided by the headers. */
function matches(c: Web, m: Message, version: string) {
  const mismatch = (what: string) => new Wrong(-32020, `Header mismatch: ${what}.`), said = (h: string) => c.req.header(h);
  if (said('mcp-protocol-version') !== version) throw mismatch(`MCP-Protocol-Version is ${said('mcp-protocol-version') ?? 'missing'}, the request says ${version}`);
  if (said('mcp-method') !== m.method) throw mismatch(`Mcp-Method is ${said('mcp-method') ?? 'missing'}, the request says ${m.method}`);
  const name = m.method === 'tools/call' || m.method === 'prompts/get' ? m.params?.name : m.method === 'resources/read' ? m.params?.uri : undefined;
  if (typeof name === 'string' && (said('mcp-name') === undefined || decoded(said('mcp-name')!) !== name)) throw mismatch(`Mcp-Name is ${said('mcp-name') ?? 'missing'}, the request says ${name}`);
}

async function modern(c: Web, ctx: Asking, m: Message & { method: string }): Promise<object> {
  const p = m.params ?? {}, meta = p._meta ?? {}, version = meta[META + 'protocolVersion'];
  if (typeof version !== 'string') throw params(`Every request needs ${META}protocolVersion in _meta.`);
  if (!NOW.includes(version)) throw new Wrong(-32022, 'Unsupported protocol version', 400, { supported: [...NOW, ...BEFORE], requested: version });
  if (typeof meta[META + 'clientCapabilities'] !== 'object') throw params(`Every request needs ${META}clientCapabilities in _meta.`);
  matches(c, m, version);
  const me = { [META + 'serverInfo']: about(ctx.home) };
  const result = m.method === 'server/discover' ? { supportedVersions: [...NOW, ...BEFORE], capabilities: CAN, instructions: INSTRUCTIONS } : await answer({ ...ctx, shows: canShow(meta[META + 'clientCapabilities']) }, m.method, p);
  return { resultType: 'complete', ...result, ...kept(m.method, p), _meta: { ...(result as { _meta?: object })._meta, ...me } };
}
/** Older clients say only once what they can do. The one thing that matters later comes back as the name of a session, which they send along from then on. */
const SHOWS = 'shows-';
async function legacy(ctx: Asking, m: Message & { method: string }): Promise<object> {
  const p = m.params ?? {}; if (m.method === 'ping') return {};
  if (m.method === 'initialize') return { protocolVersion: BEFORE.includes(p.protocolVersion) ? p.protocolVersion : BEFORE[0], capabilities: CAN, serverInfo: about(ctx.home), instructions: INSTRUCTIONS };
  return answer(ctx, m.method, p);
}
const isModern = (c: Web, m: Message) => m.params?._meta?.[META + 'protocolVersion'] !== undefined || m.method === 'server/discover' || NOW.includes(c.req.header('mcp-protocol-version') ?? '');

/** One message in, one reply out, or nothing for a notification. */
async function reply(c: Web, ctx: Asking, m: Message): Promise<{ status: number; body: object; more?: Record<string, string> } | null> {
  if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'That is not a JSON-RPC 2.0 message.' } } };
  if (typeof m.method !== 'string' || m.id === undefined || m.id === null) return null;
  const now = isModern(c, m), known = m as Message & { method: string };
  try {
    const result = await (now ? modern(c, ctx, known) : legacy({ ...ctx, shows: c.req.header('mcp-session-id')?.startsWith(SHOWS) }, known));
    return { status: 200, body: { jsonrpc: '2.0', id: m.id, result }, ...(!now && m.method === 'initialize' && canShow(m.params?.capabilities) ? { more: { 'mcp-session-id': SHOWS + crypto.randomUUID() } } : {}) };
  } catch (e) {
    const w = e instanceof Wrong ? e : e instanceof Fault ? new Wrong(-32602, [e.message, e.fix].filter(Boolean).join(' ')) : null; if (!w) { console.error('mcp', m.method, (e as Error).stack ?? e); ctx.later(report(ctx.env, e, { route: '/mcp', part: 'request' })); }
    // Older clients read any other status as a broken connection.
    return { status: now ? (w?.status ?? 500) : 200, body: { jsonrpc: '2.0', id: m.id, error: { code: w?.code ?? -32603, message: w?.message ?? 'Something broke on Scry’s side. Try once more.', ...(w?.data ? { data: w.data } : {}) } } };
  }
}

// ── The door ─────────────────────────────────────────────────────────────────

/** Whose agent this is: connected in the browser, or with a token from Settings. A cookie never opens this. */
async function asking(c: Web): Promise<Asking> {
  const mount = mountOf(c.env, c.req.raw), bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
  if (!bearer) throw new Fault('signed_out', 'Connect to Scry first.');
  if (!bearer.startsWith('scry_mcp_')) return who(c);
  const a = await connected(c.env, bearer, resourceOf(mount)); if (!a) throw new Fault('signed_out', 'This connection has run out or was ended.', 'Connect again.');
  const now = (c.env.LOCAL === '1' && Number(c.req.header('x-scry-now'))) || Date.now();
  return { env: c.env, db: c.env.DB, now, owner: a.id, email: a.email, tz: a.tz && a.tz !== 'UTC' ? a.tz : c.req.header('x-scry-tz') || 'UTC', actor: `agent:${a.name}`, writes: a.writes, home: mount.href, asked: c.req.raw.headers, later: (work) => c.executionCtx.waitUntil(work.catch((e) => { console.error('later', e); return report(c.env, e, { route: '/mcp', part: 'request' }); })) };
}
/** Pages that may call this: our own, and programs running on the person's own computer. Everything else that sends an origin is a web page that should not. */
function mayCall(env: Env, origin: string | undefined): boolean {
  if (!origin) return true; if (originAllowed(env, origin)) return true;
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname); } catch { return false; }
}

export async function mcp(c: Web): Promise<Response> {
  const origin = c.req.header('origin'), cors: Record<string, string> = origin ? { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-expose-headers': 'WWW-Authenticate, Mcp-Session-Id' } : {};
  const send = (status: number, body: unknown, more: Record<string, string> = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...(body === null ? {} : { 'content-type': 'application/json' }), 'cache-control': 'no-store', ...cors, ...more } });
  const refuse = (status: number, code: number, message: string, more = {}) => send(status, { jsonrpc: '2.0', id: null, error: { code, message } }, more);
  if (!mayCall(c.env, origin)) return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'That page may not call Scry.' } }), { status: 403, headers: { 'content-type': 'application/json' } });
  if (c.req.method === 'OPTIONS') return send(204, null, { 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': c.req.header('access-control-request-headers') ?? '*', 'access-control-max-age': '86400' });
  if (c.req.method !== 'POST') return refuse(405, -32600, 'Send POST. There is no stream to open and no session to end.', { allow: 'POST, OPTIONS' });
  let ctx: Asking; try { ctx = await asking(c); } catch (e) { if (!(e instanceof Fault)) throw e; return refuse(e.status, -32600, [e.message, e.fix].filter(Boolean).join(' '), e.status === 401 ? { 'www-authenticate': challenge(mountOf(c.env, c.req.raw)) } : {}); }
  let body: Message | Message[]; try { body = await c.req.json(); } catch { return refuse(400, -32700, 'That is not JSON.'); }
  if (!Array.isArray(body)) { const r = await reply(c, ctx, body); return r ? send(r.status, r.body, r.more) : send(202, null); }
  if (!body.length || body.length > 50) return refuse(400, -32600, 'Send between one and fifty messages at once.');
  const all = (await Promise.all(body.map((m) => reply(c, ctx, m)))).flatMap((r) => r?.body ?? []); return all.length ? send(200, all) : send(202, null);
}
