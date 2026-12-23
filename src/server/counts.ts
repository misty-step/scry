/** Which of the things people do are counted, and what is said about each. SPEC.md lists them all under "What Scry counts". telemetry.ts sends them. */
import type { Result } from '../shared/types.ts';
import { learnerOf, mountOf } from './account/auth.ts';
import type { Web } from './app.ts';
import { json, type Ctx, type Env } from './env.ts';
import type { Job } from './make/jobs.ts';
import { asksNot, counting, pageOf, person, report, reporting, route, track, trafficSource, visitor, type About, type Event, type Props } from './telemetry.ts';

const AWAY = 30 * 60_000;

/**
 * What someone's browser last said about being counted: "quiet" when it asked not to be, or which robot of ours it is. Work that goes on
 * without them, and their agents, go by it.
 */
const saidBy = (h: Headers) => (asksNot(h) ? 'quiet' : trafficSource(h.get('user-agent')));
const kept = async (env: Env, owner: number) => (await env.DB.prepare('SELECT counted FROM prefs WHERE owner=?').bind(owner).first<string>('counted')) ?? '';
const keep = (env: Env, owner: number, said: string) => (said ? env.DB.prepare('INSERT INTO prefs(owner,counted) VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET counted=?2 WHERE counted<>?2').bind(owner, said) : env.DB.prepare(`UPDATE prefs SET counted='' WHERE owner=? AND counted<>''`).bind(owner)).run();

/** Something a person or their agent did. Nothing is sent for whoever asked not to be counted. */
async function did(env: Env, owner: number, event: Event, where: string, props: Props, more: Pick<About, 'at' | 'once'> = {}, h?: Headers): Promise<void> {
  const said = h ? saidBy(h) : await kept(env, owner); if (said === 'quiet') return;
  await track(env, event, { who: await person(env, owner), route: where, source: said, ...more }, props);
}
/** From the app, their browser speaks for itself. An agent says nothing about it. */
const own = (ctx: Ctx) => (ctx.actor === 'you' ? ctx.asked : undefined);
const via = (ctx: Ctx) => (ctx.actor === 'you' ? 'app' : 'agent');

// ── Operations ───────────────────────────────────────────────────────────────

/** Called with whatever an operation did. Most of them are not counted. */
export async function count(ctx: Ctx, name: string, input: Record<string, unknown>, out: unknown): Promise<void> {
  const { env, owner } = ctx, tell = (event: Event, props: Props = {}, more?: Pick<About, 'at' | 'once'>) => did(env, owner, event, `/api/v2/${name}`, props, more, own(ctx));
  switch (name) {
    // Every opening of the app asks this first.
    case 'me': if (ctx.actor === 'you' && ctx.asked) await keep(env, owner, saidBy(ctx.asked)); return;
    case 'answer': {
      const r = out as Result, row = await env.DB.prepare('SELECT counts FROM answer WHERE id=?').bind(r.id).first<{ counts: number }>();
      return reviewed(ctx, `/api/v2/${name}`, { exact: r.by === 'exact', practice: !row?.counts, outcome: r.outcome, ms: Math.round(r.ms), help: Number(input.help) || 0, how: String((input.reply as { how: string }).how), from: String(input.via) }, { at: r.at, once: r.id });
    }
    case 'learned': {
      const t = await env.DB.prepare(`SELECT t.at, t.took, t.help, t.lesson<>'' drawn FROM taught t WHERE t.idea=? AND t.owner=? ORDER BY t.at DESC LIMIT 1`).bind(input.idea, owner).first<{ at: number; took: number; help: number; drawn: number }>(); if (!t) return;
      const once = `${String(input.idea)}:${t.at}`; await began(ctx, `/api/v2/${name}`, t.at, once);
      return tell('lesson_finished', { via: via(ctx), took: Math.round(t.took / 1000), drawn: !!t.drawn, again: !!t.help }, { at: t.at, once });
    }
    case 'overrule': case 'doubt': {
      if (!input.answer) return; const was = await env.DB.prepare(`SELECT json_extract(COALESCE(was,judged),'$.outcome') outcome, json_extract(COALESCE(was,judged),'$.by') by FROM answer WHERE id=? AND owner=?`).bind(input.answer, owner).first<{ outcome: string; by: string }>();
      return tell('question_overruled', { via: via(ctx), from: was?.outcome, to: name === 'doubt' ? 'doubted' : String(input.outcome), by: was?.by });
    }
    case 'billing': if (input.to === 'subscribe') await tell('checkout_started'); return;
    // The browser gives a device a new address now and then. That is not somebody turning it on.
    case 'push_subscribe': if (!input.again) await tell('push_enabled'); return;
  }
}

/** An answer was judged, or several at once by an agent of the first version. */
export async function reviewed(ctx: Ctx, where: string, props: Props, more: { at?: number; once?: string } = {}): Promise<void> {
  if (!counting(ctx.env)) return; const once = more.once ?? crypto.randomUUID(), at = more.at ?? ctx.now;
  // An agent may give the same second for one answer after another. That is one beginning.
  await began(ctx, where, at, more.once ?? `${ctx.owner}:${at}`); await did(ctx.env, ctx.owner, 'card_reviewed', where, { via: via(ctx), ...props }, { at, once }, own(ctx));
}
/** The first answer or lesson after half an hour of neither. The app opens on the next step, so opening it says nothing. */
async function began(ctx: Ctx, where: string, at: number, once: string): Promise<void> {
  const busy = await ctx.db.prepare(`SELECT EXISTS(SELECT 1 FROM answer WHERE owner=?1 AND at<?2 AND at>?3 AND via<>'import') OR EXISTS(SELECT 1 FROM taught WHERE owner=?1 AND at<?2 AND at>?3) busy`).bind(ctx.owner, at, at - AWAY).first<number>('busy'); if (busy) return;
  await did(ctx.env, ctx.owner, 'study_started', where, { via: via(ctx), scoped: /\/study\/\w/.test(ctx.asked?.get('referer') ?? '') }, { at, once }, own(ctx));
}

// ── Work in the background ───────────────────────────────────────────────────

/** A job that ended for good, one way or the other. */
export async function worked(env: Env, job: Job, ok: boolean): Promise<void> {
  if (!counting(env)) return; const input = json<{ more?: string; brought?: string }>(job.input, {}), where = `job/${job.kind}`;
  if (job.kind === 'outline' && input.more === undefined && job.topic) {
    const t = await env.DB.prepare(`SELECT kind, (SELECT COUNT(*) FROM idea WHERE topic=topic.id AND deleted_at=0) ideas, (SELECT MIN(q.created_at) FROM question q JOIN idea i ON i.id=q.idea WHERE i.topic=topic.id) first FROM topic WHERE id=?`).bind(job.topic).first<{ kind: string; ideas: number; first: number | null }>(); if (!t) return;
    const since = (ms: number) => Math.round((ms - job.created_at) / 1000);
    await did(env, job.owner, 'topic_made', where, { kind: t.kind, ok, took: since(Date.now()), ideas: t.ideas, ...(t.first && t.first >= job.created_at ? { first: since(t.first) } : {}) }, { once: `${job.id}:${job.created_at}` });
  }
  if (job.kind === 'import' && ok && input.brought) {
    // A daily look that found nothing leaves no row behind.
    const b = await env.DB.prepare('SELECT kind, state, tally, plan FROM brought WHERE id=?').bind(input.brought).first<{ kind: string; state: string; tally: string; plan: string }>(); if (b && (b.kind !== 'readwise' || b.state !== 'done')) return;
    await did(env, job.owner, 'readwise_synced', where, { added: b ? (json<{ newer?: number }>(b.tally, {}).newer ?? 0) : 0, daily: !b || !!json<{ quiet?: boolean }>(b.plan, {}).quiet }, { once: input.brought });
  }
}

// ── Pages and replies ────────────────────────────────────────────────────────

/** Whoever is behind a request, if they are signed in. Someone's first request makes their library, whichever that is. */
const known = async (c: Web): Promise<number> => (c.req.header('cookie') ? ((await learnerOf(c.env, mountOf(c.env, c.req.raw), c.req.raw.headers, welcome(c)))?.id ?? 0) : 0);
/** Someone new has a library, wherever they came in. Their agent may be the next we hear of, so what their browser says is kept from here on. */
export const welcome = (c: Web) => (owner: number): void => {
  const { env, req: { raw: { headers: h } } } = c, said = saidBy(h);
  c.executionCtx.waitUntil((async () => { if (said) await keep(env, owner, said); await did(env, owner, 'signup_completed', '/', {}, { once: String(owner) }, h); })().catch((e: unknown) => { console.error('welcome', e); return report(env, e, { route: 'later', part: 'request' }); }));
};

const OPEN = new Set(['/', '/signin', '/signup', '/pricing', '/privacy', '/terms']);
/** A page was opened. In the app that is every page someone goes to, which the browser tells us; the first version was loaded again for each. */
export async function opened(c: Web, path: string): Promise<void> {
  const { env } = c, h = c.req.raw.headers; if (!counting(env) || asksNot(h)) return;
  const owner = await known(c), page = pageOf(path), at = owner && page === '/' ? '/study' : !owner && !OPEN.has(page) && page !== 'other' ? '/signin' : page;      // where each of these was in the first version
  await track(env, '$pageview', { who: owner ? await person(env, owner) : await visitor(env, h), route: at === 'other' ? '/other' : at, source: trafficSource(h.get('user-agent')) });
}

/** After every reply. It has been worked out by now and is not waited for. */
export function after(c: Web): void {
  const { env, req, res, error } = c, counts = counting(env); if (!counts && !reporting(env)) return;
  const later = (work: Promise<unknown>) => { try { c.executionCtx.waitUntil(work); } catch { /* asked from inside, by a test or by the payment stand-in */ } };
  const broke = error ?? c.get('broke');
  if (res.status >= 500 || c.get('broke')) later(report(env, broke ?? new BadReply(), { route: `${req.method} ${route(req.path)}`, part: 'request', status: res.status }));
  else if (!counts || res.status !== 200) return;
  else if (req.method === 'POST' && req.path === '/webhooks/stripe') later(paid(env, res.clone(), req.text()));
  // The app is a page like any other to the server, but says for itself which one was opened. Where the app is installed, a browser asks for
  // each of these pages twice: once ahead of the service worker, which has no use for it.
  else if (req.method === 'GET' && !c.get('app') && !req.header('service-worker-navigation-preload') && res.headers.get('content-type')?.startsWith('text/html')) later(opened(c, req.path));
}
/** A reply that said something broke, though nothing was thrown. */
class BadReply extends Error {}

/** Stripe said that someone has paid for the first time, and its signature was good. The same message again comes back as "duplicate". */
async function paid(env: Env, reply: Response, sent: Promise<string>): Promise<void> {
  const { type, result, event } = await reply.json<{ type?: string; result?: string; event?: string }>(); if (type !== 'checkout.session.completed' || result !== 'processed') return;
  const owner = Number(json<{ data?: { object?: { client_reference_id?: string } } }>(await sent, {}).data?.object?.client_reference_id); if (Number.isSafeInteger(owner) && owner > 0) await did(env, owner, 'subscription_started', '/webhooks/stripe', {}, { once: event });
}
