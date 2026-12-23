/**
 * What Scry's own server tells PostHog (how it is used) and Sentry (what broke). Nothing in the browser talks to either.
 * No event holds a word anyone wrote, an answer, an address or a title: only what is listed in SPEC.md under "What Scry counts".
 * Names, properties and the scrambled IDs are the first version's, letter for letter, so its charts and alerts go on and people stay the same people.
 *
 * Both do nothing without their key, on someone's own machine, or at an address that is only for trying things out.
 * Whoever calls these hands the promise to `waitUntil`. It never rejects.
 */
import { VERSION } from '../shared/agents.ts';
import { Declined, Fault, type Ctx, type Env } from './env.ts';
import { frames, type Frame } from './places.ts';

export type Event = '$pageview' | 'signup_completed' | 'study_started' | 'card_reviewed' | 'readwise_synced' | 'topic_made' | 'lesson_finished' | 'question_overruled' | 'checkout_started' | 'subscription_started' | 'push_enabled';
export type Props = Record<string, string | number | boolean | undefined>;
const LIVE = 'scry.mistystep.io', TOOL = 'scry-edge';

// ── Where this is, and whether it may speak ──────────────────────────────────

export const hostOf = (env: Env) => { const first = env.MOUNTS?.split(',')[0]?.trim() ?? ''; return URL.canParse(first) ? new URL(first).hostname : ''; };
export const environment = (env: Env) => (env.LOCAL === '1' ? 'local' : hostOf(env) === LIVE ? 'production' : 'preview');
/** The commit this was built from, if whoever deployed it said so. */
export const commit = (env: Env) => [env.RELEASE, env.BUILD].find((r) => /^[0-9a-f]{40}$/.test(r ?? '')) ?? null;
const release = (env: Env) => commit(env) ?? VERSION;
/** Machines and throwaway addresses never report. */
const away = (env: Env) => env.LOCAL !== '1' && !/^$|^\[?::1\]?$|^127\.|^0\.0\.0\.0$|(^|\.)localhost$|\.workers\.dev$|\.on\.boat\.dev$/.test(hostOf(env));
export const counting = (env: Env) => away(env) && !!env.POSTHOG_API_KEY?.trim();
export const reporting = (env: Env) => away(env) && !!sentry(env.SENTRY_DSN);

/** They asked their browser not to be counted: Do Not Track, or Global Privacy Control. */
export const asksNot = (h: Headers) => h.get('sec-gpc') === '1' || h.get('dnt') === '1';
/** Our own robots, told apart from people. */
export const trafficSource = (agent: string | null) => (/MistyStep-Simulacra/i.test(agent ?? '') ? 'simulacra' : /MistyStep-QA/i.test(agent ?? '') ? 'qa' : '');

// ── Who, without saying who ──────────────────────────────────────────────────

export async function digest(secret: string, text: string): Promise<string> {
  const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode('scry-telemetry:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text))).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}
/** Someone with an account: their number, scrambled with a key only the server has. */
export const person = async (env: Env, owner: number) => 'learner_' + (await digest(env.AUTH_SECRET || '', 'learner:' + owner));
/** Someone without one: address, browser and day, scrambled. It is another every day and kept nowhere. */
export const visitor = async (env: Env, h: Headers) => 'visitor_' + (await digest(env.AUTH_SECRET || '', `visitor:${new Date().toISOString().slice(0, 10)}:${h.get('cf-connecting-ip') ?? ''}|${h.get('user-agent') ?? ''}`));

// ── Addresses, reduced to their route ────────────────────────────────────────

/** Every fixed word in an address of ours. The app adds its own as it starts (`knows`). Any other word is somebody's, or an ID. */
const words = new Set(['api', 'auth', 'sign-in', 'sign-out', 'email-otp', 'send-verification-otp', 'magic-link', 'verify', 'get-session', 'device', 'code', 'token', 'approve', 'deny', 'passkey', 'generate-register-options', 'verify-registration', 'generate-authenticate-options', 'verify-authentication', 'list-user-passkeys', 'delete-passkey']);
export const knows = (paths: Iterable<string>) => { for (const p of paths) for (const s of p.split('/')) if (/^[\w.-]+$/.test(s)) words.add(s); };
export const route = (path: string) => '/' + path.replace(/[?#].*/s, '').split('/').filter(Boolean).slice(0, 8).map((s) => (words.has(s) ? s : ':id')).join('/');

/** The pages there are. A test holds this against the app's own list. Anything else is `other`. */
const PAGES = new Set(['/', '/study', '/study/:id', '/library', '/map', '/topic/:id', '/read/:id', '/idea/:id', '/declaration', '/hands-free', '/bring', '/connect', '/predictions', '/settings', '/settings/plan', '/settings/agents', '/settings/reminders', '/settings/feedback', '/signin', '/signup', '/pricing', '/privacy', '/terms']);
export function pageOf(path: string): string {
  const [first = '', ...rest] = path.replace(/[?#].*/s, '').split('/').filter(Boolean), whole = '/' + [first, ...rest].join('/'), any = `/${first}/:id`;
  return PAGES.has(whole) ? whole : rest.length === 1 && PAGES.has(any) ? any : 'other';
}

// ── PostHog ──────────────────────────────────────────────────────────────────

export interface About {
  /** From `person` or `visitor`. */ who: string; /** The page or operation it happened in. */ route: string; /** `trafficSource`. */ source?: string;
  /** When, in Unix ms, if not now. */ at?: number; /** What makes this one event and no other: told twice, it counts once. */ once?: string;
}
/** Whether it got there changes nothing, and in the background the next job may be waiting for this one to be over. */
const PATIENCE = 1500;
const post = async (name: string, url: string, headers: Record<string, string>, body: string): Promise<void> => {
  try {
    const r = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(PATIENCE), headers: { 'user-agent': `${TOOL}/${VERSION}`, ...headers }, body });
    if (!r.ok) console.warn('telemetry:' + name, r.status); await r.body?.cancel();
  } catch (e) { console.warn('telemetry:' + name, e instanceof Error ? e.name : 'Error'); }
};

export async function track(env: Env, event: Event, about: About, props: Props = {}): Promise<void> {
  if (!counting(env)) return;
  const host = hostOf(env), once = about.once && (await digest(env.AUTH_SECRET || '', `once:${event}:${about.once}`));
  await post('posthog', (env.POSTHOG_HOST?.trim() || 'https://us.i.posthog.com').replace(/\/$/, '') + '/i/v0/e/', { 'content-type': 'application/json' }, JSON.stringify({
    api_key: env.POSTHOG_API_KEY!.trim(), event, distinct_id: about.who, timestamp: new Date(about.at ?? Date.now()).toISOString(),
    ...(once ? { uuid: once.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, '$1-$2-5$3-8$4-$5') } : {}),
    properties: {
      $host: host, $lib: TOOL, $process_person_profile: false, $geoip_disable: true, project: 'scry', repo: 'misty-step/scry', environment: environment(env), release: release(env), version: VERSION, traffic_source: about.source || undefined,
      ...(event === '$pageview' ? { $current_url: `https://${host}${about.route}`, $pathname: about.route } : { route: about.route }), ...props,
    },
  }));
}

// ── Sentry ───────────────────────────────────────────────────────────────────

export function sentry(dsn?: string): { key: string; dsn: string; endpoint: string } | null {
  const raw = dsn?.trim(); if (!raw || !URL.canParse(raw)) return null;
  const u = new URL(raw), parts = u.pathname.split('/').filter(Boolean), project = parts.pop() ?? '', at = u.host + parts.map((p) => '/' + p).join('');
  // Plain http is only for a stand-in on this machine.
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) || !u.username || !/^\d+$/.test(project)) return null;
  return { key: u.username, dsn: `${u.protocol}//${u.username}@${at}/${project}`, endpoint: `${u.protocol}//${at}/api/${project}/envelope/` };
}

export interface Trouble { type: string; message: string; frames: Frame[]; route: string; source: 'worker' | 'browser'; part: string; status?: number }
export function envelope(env: Env, dsn: string, t: Trouble): string {
  const event_id = crypto.randomUUID().replaceAll('-', '');
  return [{ event_id, sent_at: new Date().toISOString(), dsn }, { type: 'event' }, {
    event_id, timestamp: Date.now() / 1000, platform: 'javascript', level: 'error', logger: TOOL, server_name: hostOf(env), release: release(env), environment: environment(env),
    tags: { route: t.route, source: t.source, part: t.part, ...(t.status ? { status: String(t.status) } : {}) },
    // With a stack Sentry sorts by where it happened. Without one, by what it was.
    ...(t.frames.length ? {} : { fingerprint: [t.source, t.type, t.route, t.message] }),
    exception: { values: [{ type: t.type, value: t.message, ...(t.frames.length ? { stacktrace: { frames: t.frames } } : {}) }] },
  }].map((o) => JSON.stringify(o)).join('\n');
}
export async function capture(env: Env, t: Trouble): Promise<void> {
  const to = away(env) ? sentry(env.SENTRY_DSN) : null; if (!to || !room(`trouble:${t.type}:${t.route}:${t.message}`, 10, 600_000)) return;
  await post('sentry', to.endpoint, { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${to.key}, sentry_client=${TOOL}/${VERSION}` }, envelope(env, to.dsn, t));
}

/** What an error may say about itself: what kind it is, and the database's own code for it. Its message can quote what someone wrote, so that never goes. */
function kindOf(e: unknown): { type: string; why: string } {
  if (e instanceof Fault) return { type: e.code === 'model' ? 'ModelFailed' : 'Unavailable', why: typeof e.cause === 'string' ? e.cause : e.code };
  if (e instanceof Declined) return { type: 'Declined', why: e.message };
  if (!(e instanceof Error)) return { type: 'Thrown', why: '' };
  const name = e.name === 'Error' ? e.constructor.name : e.name, code = /^E_[A-Z_]{3,40}$/.exec(String((e as { code?: unknown }).code))?.[0];      // Cloudflare's, for email
  return { type: /^[A-Za-z][\w$]{0,59}$/.test(name) ? name : 'Error', why: code ?? [...new Set(e.message.match(/\b(?:D1|SQLITE|R2)_[A-Z_]{3,40}\b/g))].slice(0, 3).join(' ') };
}
/** The stack without the message, whose lines could look like more of it. */
const stackOf = (e: unknown) => { if (!(e instanceof Error)) return ''; const s = String(e.stack ?? ''), at = e.message ? s.indexOf(e.message) : -1; return at < 0 ? s : s.slice(at + e.message.length); };

/** An error with a status is one of ours, worded for whoever asked. What broke is underneath, if it says. */
const beneath = (e: unknown): unknown => (e instanceof Error && 'status' in e && e.cause instanceof Error ? beneath(e.cause) : e);

const told = new WeakSet<object>();
export interface Where { route: string; part: 'request' | 'job' | 'cron' | 'model'; status?: number }
/**
 * Something broke. `route` says where, in words of ours: "POST /api/v2/add", "job/outline", "cron/ready", "model/judge".
 * One failure passes several who would each report it: the first does. A `Fault` a person caused, or can put right, is no failure of ours.
 */
export async function report(env: Env, broken: unknown, at: Where): Promise<void> {
  if (broken instanceof Fault && broken.status < 500) return; const e = beneath(broken);
  if (e && typeof e === 'object') { if (told.has(e)) return; told.add(e); }
  if (!reporting(env)) return;
  const { type, why } = kindOf(e);
  // A Fault is thrown on purpose, with a stack that only says who gave up.
  await capture(env, { type, message: `${type} in ${at.route}${why ? ` (${why})` : ''}`, frames: e instanceof Fault ? [] : frames(stackOf(e)), route: at.route.replace(/^[A-Z]+ /, ''), source: 'worker', part: at.part, status: at.status });
}
/** The same, from work under way. What fails in a job that may be tried again is no news yet. */
export const broke = async (ctx: Ctx, e: unknown, at: Where): Promise<void> => { if (ctx.broken) ctx.broken.push([e, at]); else await report(ctx.env, e, at); };

// ── What a browser says broke ────────────────────────────────────────────────

const TYPES = new Set(['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'EvalError', 'AggregateError', 'DOMException', 'SecurityError', 'NotAllowedError', 'NetworkError', 'QuotaExceededError', 'InvalidStateError', 'UnhandledRejection']);
/** Anybody can send anything here, so nothing sent is passed on: only which of the things we know it was. */
export function fromBrowser(input: unknown): Trouble {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>, type = TYPES.has(o.type as string) ? (o.type as string) : 'Error', where = pageOf(typeof o.route === 'string' ? o.route : 'x/x');
  return { type, message: `${type} on ${where}`, frames: frames(typeof o.stack === 'string' ? o.stack.slice(0, 4000) : '', true), route: where, source: 'browser', part: 'browser' };
}

const windows = new Map<string, { n: number; until: number }>();
/** At most so many of a kind in so many ms, in this isolate. Enough to keep a loop from costing anything. */
export function room(kind: string, most: number, span = 60_000, now = Date.now()): boolean {
  if (windows.size > 2000) windows.clear();
  let w = windows.get(kind); if (!w || w.until <= now) windows.set(kind, (w = { n: 0, until: now + span }));
  return w.n < most && !!++w.n;
}
