/**
 * The first version's API, for the tools people already use. It answers in the same shapes, over the new library, and every answer says
 * where the new one is. Nothing new goes in here.
 */
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { dayOf, dayStart, nextDay } from '../../../shared/memory.ts';
import { mountOf } from '../../account/auth.ts';
import { run, who, type App } from '../../app.ts';
import { reviewed as reviewedNow } from '../../counts.ts';
import { Fault, json, type Ctx } from '../../env.ts';
import { allowance } from '../../models/meter.ts';
import { streamed } from '../zip.ts';
import { BEST, cardOf, cards, DUE, iso, LIVE, numbered, outline, reviewNumbers, shown, type Card, type Spot } from './cards.ts';
import { exported, listed } from './export.ts';
import { add, change, pin, putOff, topicGone, undelete } from './items.ts';
import { ARCHIVED } from './old.ts';
import { answered, batch, graded, missing, Refusal, review, reviewed, state, today, type Graded, type Stored } from './study.ts';

type C = Context<App>;
type Who = Ctx & { writes: boolean };
type Needs = 'nothing' | 'plan' | 'study';
const v1 = new Hono<App>().basePath('/api/v1');
export const routes = (app: Hono<App>) => app.route('/', v1);

const STATUS = { bad_input: 422, signed_out: 401, plan: 402, read_only: 403, not_found: 404, clash: 409, too_much: 422, slow_down: 429, model: 503, busy: 503 } as const;
v1.onError((e, c) => {
  if (e instanceof Refusal) return c.json({ error: e.message, ...e.more }, e.status);
  if (e instanceof Fault) return c.json({ error: e.message }, STATUS[e.code]);
  console.error(c.req.method, c.req.path, e.stack ?? e); return c.json({ error: 'Something broke on our side. Try again later.' }, 500);
});
v1.use('*', async (c, next) => { await next(); c.header('Link', `<${mountOf(c.env, c.req.raw).href}api/v2>; rel="successor-version"`); });

/** Who is asking, and whether they may. A key that can only read reads; a plan that has ended still counts and exports. */
async function enter(c: C, needs: Needs): Promise<Who> {
  const study = needs === 'study', writes = c.req.method !== 'GET' || (study && /\/(due|next)$/.test(c.req.path));
  const ctx = await who(c).catch((e) => { throw e instanceof Fault && e.code === 'signed_out' ? new Refusal(401, study ? 'Please sign in.' : 'Sign in or provide a valid API key.') : e; });
  if (writes && !ctx.writes) throw new Refusal(403, study ? 'This key is read-only.' : 'This API key does not allow that action.');
  if (needs !== 'nothing' && !(await allowance(ctx)).open) throw new Refusal(402, study ? 'Study requires an active plan.' : 'An active plan is required.');
  return ctx;
}
const on = (method: string, paths: string[], needs: Needs, f: (c: C, ctx: Who) => Promise<Response>) => v1.on(method, paths, async (c) => f(c, await enter(c, needs)));
async function body<T extends z.ZodType>(c: C, shape: T): Promise<z.output<T>> {
  const parsed = shape.safeParse(await c.req.json().catch(() => null)); if (parsed.success) return parsed.data; const issue = parsed.error.issues[0];
  if (issue && ['too_small', 'too_big', 'custom'].includes(issue.code)) throw new Refusal(422, issue.message, { field: issue.path.at(-1) });
  throw new Refusal(400, 'Send a valid JSON object. Omit optional fields; null is not a value.');
}
/** `42` or `scry#42`. */
const id = (c: C) => { const raw = c.req.param('id')?.replace(/^scry#/, '') ?? ''; return /^\d+$/.test(raw) && Number.isSafeInteger(+raw) ? +raw : 0; };
const one = async (ctx: Ctx, n: number): Promise<Card> => { const c = await cardOf(ctx, n); if (!c) throw missing(); return c; };
const words = (s = '') => s.trim().split(/\s+/).filter(Boolean);
/** A whole number from the address, or -1 if it is anything else. */
const param = (c: C, key: string, otherwise = 0) => { const all = c.req.queries(key); return !all ? otherwise : all.length === 1 && /^\d+$/.test(all[0]!) && Number.isSafeInteger(+all[0]!) ? +all[0]! : -1; };
const spotOf = async (ctx: Ctx, n: number): Promise<Spot | null> => { if (!n) return null; const s = (await outline(ctx)).at.get(n); if (!s) throw missing(); return s; };
const inside = (s: Spot, at: number): [string, unknown[]] => (s.section ? [` AND i.topic=?${at} AND i.section=?${at + 1}`, [s.topic, s.section]] : [` AND i.topic=?${at}`, [s.topic]]);

// ── Topics ───────────────────────────────────────────────────────────────────

on('GET', ['/ideas', '/agent/decks'], 'plan', async (c, ctx) => {
  const q = words(c.req.query('q')?.toLowerCase()); return c.json({ ideas: (await outline(ctx)).list.filter((i) => q.every((w) => `${i.title} ${i.summary}`.toLowerCase().includes(w))) });
});
on('GET', ['/ideas/:id'], 'plan', async (c, ctx) => {
  const { list, at } = await outline(ctx), idea = list.find((i) => i.id === id(c)), spot = idea && at.get(idea.id); if (!spot) throw missing();
  const [and, values] = inside(spot, 2), end = nextDay(ctx.now, ctx.tz), all = await cards(ctx, and, values, 'v.n', 20_000);
  return c.json({ idea, items: all.map((i) => shown(i, end)), resources: await beside(ctx, `s.topic=?2`, spot.topic), related_ideas: list.filter((i) => spot.near.includes(i.id)).map((i) => ({ id: i.id, title: i.title })) });
});
const beside = async (ctx: Ctx, where: string, value: string) => (await ctx.db.prepare(`SELECT s.origin, s.title, s.url, CASE WHEN s.url='' THEN s.text ELSE s.note END body, s.kind FROM source s WHERE s.owner=?1 AND s.deleted_at=0 AND s.origin NOT LIKE 'readwise:%' AND ${where} ORDER BY s.added_at, s.id`).bind(ctx.owner, value).all<{ origin: string; title: string; url: string; body: string; kind: string }>()).results
  .map(({ origin, ...s }) => ({ id: Number(/^v1:beside:(\d+)$/.exec(origin)?.[1] ?? 0), ...s }));
on('PATCH', ['/ideas/:id'], 'plan', async (c, ctx) => {
  const { pinned } = await body(c, z.strictObject({ pinned: z.boolean() })); if (!(await outline(ctx)).at.has(id(c))) throw missing(); await pin(ctx, id(c), pinned); return c.json({ saved: true, pinned });
});
on('DELETE', ['/ideas/:id'], 'plan', async (c, ctx) => { if (!(await topicGone(ctx, id(c), false))) throw missing(); return c.json({ removed: true, id: id(c), restorable_days: 30 }); });
on('POST', ['/ideas/:id/restore'], 'plan', async (c, ctx) => { if (!(await topicGone(ctx, id(c), true))) throw missing(); return c.json({ restored: true, id: id(c) }); });

// ── Cards ────────────────────────────────────────────────────────────────────

on('GET', ['/items', '/agent/cards'], 'plan', async (c, ctx) => {
  const q = c.req.query(), offset = Number(q.offset || 0), limit = Math.min(Number(q.limit || 50) || 50, 200), idea = Number(q.idea || 0), terms = words(q.q), end = nextDay(ctx.now, ctx.tz), values: unknown[] = []; let and = '';
  if (![offset, limit, idea, Number(q.limit || 0)].every((n) => Number.isSafeInteger(n) && n >= 0) || !['', 'true', 'false', '1', '0'].includes(q.due || '')) throw new Refusal(400, 'Check the card filters.');
  if (terms.length > 64) throw new Refusal(400, 'Search for fewer words.');
  const with_ = (sql: string, ...v: unknown[]) => { and += sql; values.push(...v); }; await numbered(ctx);
  const spot = await spotOf(ctx, idea); if (spot) with_(...((): [string, ...unknown[]] => { const [sql, v] = inside(spot, 2); return [sql, ...v]; })());
  if (['1', 'true'].includes(q.due || '')) with_(` AND i.archived_at=0 AND ${DUE}<?${values.length + 2}`, end);
  for (const t of terms) with_(` AND instr(lower(COALESCE(q.prompt,'')||' '||COALESCE(q.answer,'')||' '||i.title||' '||i.claim||' '||t.title||' '||i.section),lower(?${values.length + 2}))>0`, t);
  const [total, items] = await Promise.all([ctx.db.prepare(`SELECT COUNT(*) n ${LIVE}${and}`).bind(ctx.owner, ...values).first<number>('n'), cards(ctx, and, values, 'v.n', limit, offset)]);
  return c.json({ total, offset, limit, items: items.map((i) => shown(i, end)) });
});
on('GET', ['/items/:id'], 'plan', async (c, ctx) => {
  const i = await one(ctx, id(c)), end = nextDay(ctx.now, ctx.tz), [past, near, raw] = await Promise.all([
    ctx.db.prepare('SELECT * FROM answer WHERE owner=? AND idea=? AND void=0 ORDER BY at DESC, id DESC LIMIT 2000').bind(ctx.owner, i.id).all<Stored>(), cards(ctx, 'AND i.topic=?2 AND i.section=?3 AND i.id<>?4', [i.topic, i.section, i.id], 'v.n', 12), ctx.db.prepare(`SELECT json_extract(raw,'$.beside') b FROM original WHERE idea=?`).bind(i.id).first<string>('b'),
  ]);
  const numbers = await reviewNumbers(ctx, past.results.map((a) => a.id)), history = past.results.map((a) => { const { model: _, question: _q, ...r } = review(a, numbers.get(a.id)!, i.n) as ReturnType<typeof review> & { question?: string }; return { ...r, practice: r.practice || undefined, explainable: r.judged_by === 'model' }; });
  const real = history.filter((h) => !h.practice), n = (v: string) => real.filter((h) => h.verdict === v).length, kept = json<{ id?: number; kind: string; title: string; url: string; body: string }[]>(raw, []), more = await beside(ctx, 's.id IN (SELECT source FROM cite WHERE idea=?2)', i.id);
  return c.json({ item: shown(i, end), reviews: { total: real.length, correct: n('correct'), almost: n('almost'), incorrect: n('incorrect'), practice: history.length - real.length }, related: near.map((x) => ({ id: x.n, question: x.prompt, idea: x.section || x.deck })), resources: [...kept.map((k) => ({ id: k.id ?? 0, title: k.title, url: k.url, body: k.body, kind: k.kind })), ...more.filter((m) => !m.id)], history });
});

const size = (s: string) => new TextEncoder().encode(s).length, required = (what: string, n: number) => z.string().trim().min(1, `A card needs ${what}.`).refine((v) => size(v) <= n, `Keep this field within ${n} bytes.`);
const Fields = z.strictObject({ question: required('a question', 1000), answer: required('an answer', 2000), idea: required('an idea', 120), exact: z.boolean().optional() });
const One = Fields.extend({ summary: z.string().max(300).optional(), relatedTags: z.array(z.string().trim().min(1).max(40)).max(8).optional(), relatedIdeas: z.array(required('an idea', 120)).max(8).optional(), source: z.string().max(200).optional() });
on('POST', ['/items', '/suggestions'], 'plan', async (c, ctx) => {
  const { items, source } = await body(c, z.strictObject({ source: z.string().max(200).optional(), items: z.array(One).min(1).max(50) })), ids = await add(ctx, items, source); return c.json({ added: ids.length, ids, status: 'in the library' }, 201);
});
on('POST', ['/agent/cards'], 'plan', async (c, ctx) => { const [n] = await add(ctx, [await body(c, One)]); return c.json({ item: shown(await one(ctx, n!), nextDay(ctx.now, ctx.tz)) }, 201); });
on('PATCH', ['/items/:id', '/agent/cards/:id'], 'plan', async (c, ctx) => {
  const set = await body(c, Fields.partial()); if (!Object.keys(set).length) throw new Refusal(422, 'Choose what to change.'); await change(ctx, await one(ctx, id(c)), set); return c.json({ saved: true, item: shown(await one(ctx, id(c)), nextDay(ctx.now, ctx.tz)) });
});
on('POST', ['/items/:id/snooze', '/agent/cards/:id/snooze'], 'plan', async (c, ctx) => {
  const end = nextDay(ctx.now, ctx.tz); await one(ctx, id(c)); await putOff(ctx, [{ id: id(c), until: end / 1000 }]); return c.json({ snoozed: true, item: shown(await one(ctx, id(c)), end) });
});
on('DELETE', ['/items/:id', '/agent/cards/:id'], 'plan', async (c, ctx) => { await run(ctx, 'remove', { ids: [(await one(ctx, id(c))).id] }); return c.json({ removed: true, id: id(c), restorable_days: 30 }); });
on('POST', ['/items/:id/restore'], 'plan', async (c, ctx) => { const i = await undelete(ctx, id(c)); if (!i) throw missing(); return c.json({ restored: true, item: shown(i, nextDay(ctx.now, ctx.tz)) }); });
on('GET', ['/removed'], 'plan', async (c, ctx) => {
  await numbered(ctx); const since = ctx.now - 30 * 86_400_000, rows = (await ctx.db.prepare(`SELECT 'card' kind, v.n id, COALESCE((SELECT q.prompt FROM question q WHERE q.id=${BEST} AND COALESCE(json_extract(q.body,'$.before'),'')=''),i.title) title, CASE WHEN i.section<>'' THEN i.section ELSE t.title END detail, i.deleted_at gone FROM idea i JOIN topic t ON t.id=i.topic JOIN v1_number v ON v.kind='card' AND v.id=i.id WHERE i.owner=?1 AND i.deleted_at>?2 AND t.deleted_at=0
    UNION ALL SELECT 'idea', (SELECT MIN(n) FROM v1_number v WHERE v.kind='topic' AND v.id=t.id AND v.section=''), t.title, t.about, t.deleted_at FROM topic t WHERE t.owner=?1 AND t.deleted_at>?2 ORDER BY gone DESC, id DESC LIMIT 2000`).bind(ctx.owner, since).all<{ kind: string; id: number; title: string; detail: string; gone: number }>()).results;
  return c.json({ removed: rows.map(({ gone, ...r }) => ({ ...r, removed_at: iso(gone) })), restorable_days: 30 });
});

// ── What is waiting ──────────────────────────────────────────────────────────

const Number_ = z.number().int().positive(), Numbers = z.array(Number_).min(1).max(500);
on('POST', ['/triage'], 'plan', async (c, ctx) => {
  const input = await body(c, z.union([z.strictObject({ ids: Numbers, snooze_days: z.number().int().min(1).max(365) }), z.strictObject({ ids: Numbers, archive: z.literal(true) }), z.strictObject({ restore: z.array(z.strictObject({ id: Number_, until: z.number().int().min(0).max(ARCHIVED) })).min(1).max(500) })]));
  const list = 'restore' in input ? input.restore : input.ids.map((n) => ({ id: n, until: 'archive' in input ? ARCHIVED : nextDay(ctx.now, ctx.tz) / 1000 + (input.snooze_days - 1) * 86_400 }));
  const previous = await putOff(ctx, list); if (!previous.length) throw missing(); return c.json({ changed: previous.length, previous });
});
on('GET', ['/queue'], 'plan', async (c, ctx) => {
  await numbered(ctx); const end = nextDay(ctx.now, ctx.tz), HELD = 'v.until*1000>=?2 AND i.archived_at=0 AND (COALESCE(m.reps,0)=0 OR m.due=MAX(v.was,v.until*1000))';
  const group = async (where: string, order: string) => {
    const [total, list] = await Promise.all([ctx.db.prepare(`SELECT COUNT(*) n ${LIVE} AND ${where}`).bind(ctx.owner, end).first<number>('n'), cards(ctx, `AND ${where}`, [end], order, 200)]);
    return { total, cards: list.map((x) => ({ id: x.n, question: x.prompt, idea: x.section || x.deck, idea_id: x.topic_n, new: !x.reps, pinned: !!x.pinned, priority: !!x.pinned, misses: x.missed, back: x.archived_at ? '' : iso(x.reps ? x.due : Math.max(x.created_at, x.until * 1000)) })) };
  };
  const [due, snoozed, archived] = await Promise.all([group(`i.archived_at=0 AND t.archived_at=0 AND t.state<>'paused' AND ${DUE}<?2`, `pinned DESC, COALESCE(m.reps,0)=0, 1.0*(${ctx.now}-m.at)/MAX(1,m.due-m.at) DESC, m.due, v.n`), group(HELD, 'v.until, v.n'), group('i.archived_at>0 AND ?2>0', 'v.n DESC')]);
  return c.json({ due, snoozed, archived });
});
/** The first version could write something here. Scry now does it in the lesson, so these are the nearest cards, and nothing is held back. */
on('POST', ['/items/:id/bridge'], 'plan', async (c, ctx) => {
  const i = await one(ctx, id(c)), near = await cards(ctx, 'AND i.topic=?2 AND i.id<>?3', [i.topic, i.id], 'i.section<>(SELECT section FROM idea WHERE id=?3), COALESCE(m.reps,0)=0, m.at DESC, v.n DESC', 3);
  return c.json({ available: false, question: i.prompt, message: 'Scry can’t write a bridge right now. Your schedule hasn’t changed.', links: near.map((x) => ({ id: x.n, question: x.prompt })) });
});

interface Set { slug: string; title: string; about: string; kind: string; ideas: number; have: boolean }
const sets = async (ctx: Who) => {
  const list = ((await run(ctx, 'starters', {})) as { starters: Set[] }).starters; await numbered(ctx);
  const have = new Map((await ctx.db.prepare(`SELECT t.origin, MIN(v.n) n FROM topic t JOIN v1_number v ON v.kind='topic' AND v.id=t.id AND v.section='' WHERE t.owner=? AND t.deleted_at=0 AND t.origin LIKE 'starter:%' GROUP BY t.id`).bind(ctx.owner).all<{ origin: string; n: number }>()).results.map((r) => [r.origin.slice(8), r.n]));
  return list.map((s) => ({ icon: 'book', idea_id: have.get(s.slug), slug: s.slug, title: s.title, description: s.about, cards: s.ideas, conceptual: s.kind !== 'text', added: have.has(s.slug) }));
};
on('GET', ['/starter-sets'], 'plan', async (c, ctx) => c.json({ sets: await sets(ctx) }));
on('POST', ['/starter-sets/:slug'], 'plan', async (c, ctx) => {
  const slug = c.req.param('slug')!, had = (await sets(ctx)).find((s) => s.slug === slug); if (!had) throw missing(); if (!had.added) await run(ctx, 'start_with', { slug });
  const now = (await sets(ctx)).find((s) => s.slug === slug)!; return c.json({ added: !had.added, slug, idea_id: now.idea_id, cards: now.cards }, had.added ? 200 : 201);
});

// ── Studying ─────────────────────────────────────────────────────────────────

on('GET', ['/due', '/study/due', '/agent/study/due', '/agent/study/next'], 'study', async (c, ctx) => { const idea = param(c, 'idea'); if (idea < 0) throw new Refusal(400, 'Use a non-negative idea ID.'); return c.json(state(await today(ctx, await spotOf(ctx, idea)), ctx, idea)); });
on('POST', ['/study/finish'], 'study', async (c) => c.json({ done: true }));

const Text = z.string().transform((s) => s.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim().replace(/\s+/gu, ' ')).join('\n').trim().replace(/\n{3,}/g, '\n\n')).refine((s) => size(s) <= 2000, 'Keep your answer within 2,000 bytes.');
const File_ = z.strictObject({ mime: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'audio/mpeg', 'audio/wav']), data: z.string().min(4).max(900_000).base64() });
const next = async (c: C, ctx: Ctx, not: number[], refill = 0) => {
  const first = param(c, 'prefetch', c.req.query('include_next') === 'true' ? 1 : 0), spot = await spotOf(ctx, param(c, 'idea')); return { ...(first > 0 ? { prefetch: await batch(ctx, spot, first, not) } : {}), ...(refill > 0 ? { next_batch: await batch(ctx, spot, Math.min(refill, 20), not) } : {}) };
};
const options = (c: C) => { if (param(c, 'prefetch') < 0 || param(c, 'idea') < 0 || !['true', 'false'].includes(c.req.query('include_next') ?? 'false')) throw new Refusal(400, 'Invalid review options.'); };
on('POST', ['/reviews', '/items/:id/again', '/agent/study/review'], 'study', async (c, ctx) => {
  const input = await body(c, z.strictObject({ item_id: Number_.optional(), answer: Text, file: File_.optional() })), practice = c.req.path.endsWith('/again'), item = practice ? id(c) : input.item_id; options(c); if (!item) throw new Refusal(422, 'Send the waiting card ID.');
  const r = await answered(ctx, item, input.answer, input.file, practice); if (r.status === 201) ctx.later(reviewedNow(ctx, '/api/v1/reviews', { exact: r.body.review.judged_by !== 'model', practice })); return c.json({ ...r.body, ...(await next(c, ctx, [item])) }, r.status);
});
on('GET', ['/reviews/:id'], 'study', async (c, ctx) => c.json((await reviewed(ctx, id(c))).body));
on('POST', ['/reviews/:id/explain'], 'study', async (c, ctx) => { const { body: { review: r } } = await reviewed(ctx, id(c)); return c.json({ review_id: r.id, text: r.reason, fallback: true }); });

on('GET', ['/study/batch'], 'study', async (c, ctx) => {
  const idea = param(c, 'idea'), limit = param(c, 'limit', 10), cursor = c.req.query('cursor'); if (idea < 0 || limit < 1) throw new Refusal(400, 'Use a positive limit and non-negative idea ID.');
  const not = (() => { try { return z.array(Number_).max(5000).parse([...(cursor ? z.array(Number_).parse(JSON.parse(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')))) : []), ...(c.req.queries('exclude_ids') ?? []).flatMap((x) => x.split(',').map(Number))]); } catch { throw new Refusal(400, 'Invalid cursor or excluded card IDs.'); } })();
  return c.json(await batch(ctx, await spotOf(ctx, idea), limit, not));
});
const Key = z.string().refine((k) => k.trim().length > 0 && size(k) <= 128, 'Use a nonblank key up to 128 bytes.');
const Rating = z.union([z.enum(['correct', 'good', 'right', 'almost', 'hard', 'close', 'incorrect', 'again', 'missed']), z.literal([1, 2, 3])]).transform((r) => ([3, 'right', 'correct', 'good'].includes(r) ? 'right' : [2, 'close', 'almost', 'hard'].includes(r) ? 'close' : 'miss') as Graded['outcome']);
const Grade = z.strictObject({ card_id: Number_, rating: Rating.optional(), grade: Rating.optional(), response_text: Text.optional(), notes: Text.optional(), duration_ms: z.number().int().nonnegative().optional(), reviewed_at: z.iso.datetime({ offset: true }).optional(), idempotency_key: Key.optional(), client_review_id: Key.optional() }).refine((r) => (r.grade || r.rating) && (!r.grade || !r.rating || r.grade === r.rating), 'Send a consistent rating.');
const Grades = z.array(Grade).min(1).max(25), Many = z.strictObject({ reviews: Grades, prefetch_limit: z.number().int().nonnegative().optional(), prefetch_next: z.boolean().optional(), exclude_card_ids: z.array(Number_).optional() });
async function submit(c: C, ctx: Who, input: z.output<typeof Many>, single: boolean) {
  if (ctx.actor === 'you') throw new Refusal(403, 'Use an agent key to record agent judgments.');
  const scope = param(c, 'idea'), refill = param(c, 'prefetch_limit', input.prefetch_limit || 0); if (scope < 0 || refill < 0 || param(c, 'prefetch') < 0 || !['true', 'false'].includes(c.req.query('include_next') ?? 'false')) throw new Refusal(400, 'Invalid idea or prefetch limit.');
  const list = input.reviews.map((r): Graded => ({ card: r.card_id, outcome: (r.grade ?? r.rating)!, said: r.response_text, notes: r.notes?.trim().replace(/\s+/g, ' ') ?? '', took: r.duration_ms, at: r.reviewed_at ? Math.floor(Date.parse(r.reviewed_at) / 1000) * 1000 : undefined, keys: [...new Set([r.idempotency_key, r.client_review_id].filter((k) => !!k))] as string[], scope }));
  const reviews = await graded(ctx, list, await spotOf(ctx, scope)), more = await next(c, ctx, [...list.map((g) => g.card), ...(input.exclude_card_ids ?? [])], refill || (input.prefetch_next ? 5 : 0)), fresh = list.filter((_, i) => !reviews[i]!.replayed);
  if (fresh.length) ctx.later(reviewedNow(ctx, '/api/v1/study/reviews', { count: fresh.length }, { at: Math.min(...fresh.map((g) => g.at ?? ctx.now)) }));
  return c.json({ ...more, ...(single ? { review: reviews[0] } : { reviews }) }, single && !reviews[0]!.replayed ? 201 : 200);
}
on('POST', ['/study/reviews'], 'study', async (c, ctx) => submit(c, ctx, { reviews: [await body(c, Grade)] }, true));
on('POST', ['/study/reviews/batch'], 'study', async (c, ctx) => { const data = await body(c, z.union([Grades, Many])); return submit(c, ctx, Array.isArray(data) ? { reviews: data } : data, false); });

// ── Numbers, history, and everything as a file ───────────────────────────────

on('GET', ['/stats', '/agent/stats'], 'nothing', async (c, ctx) => {
  const start = dayStart(ctx.now, ctx.tz), end = nextDay(ctx.now, ctx.tz), t = await today(ctx), tally = (since: number) => ctx.db.prepare(`SELECT COUNT(*) FILTER(WHERE counts=1) total, COUNT(*) FILTER(WHERE counts=1 AND outcome='right') correct, COUNT(*) FILTER(WHERE counts=1 AND outcome='close') almost, COUNT(*) FILTER(WHERE counts=1 AND outcome='miss') incorrect, COUNT(*) FILTER(WHERE counts=0) practice FROM answer WHERE owner=? AND void=0 AND at>=?`).bind(ctx.owner, since);
  const [all, day, week, library, met, plan] = (await ctx.db.batch([tally(0), tally(start), tally(ctx.now - 7 * 86_400_000), ctx.db.prepare(`SELECT COUNT(*) items, COALESCE(SUM(COALESCE(m.reps,0)=0),0) new, COALESCE(SUM(i.archived_at=0 AND ${DUE}<?2),0) due_today, COALESCE(SUM(i.archived_at=0 AND m.reps>0 AND m.due<?2),0) reviews_due_today ${LIVE}`).bind(ctx.owner, end),
    ctx.db.prepare('SELECT COUNT(*) n FROM idea WHERE owner=? AND taught_at>=? AND deleted_at=0').bind(ctx.owner, start), ctx.db.prepare('SELECT status, cancel_at_period_end, customer_ref, period_end, allowance_micros FROM subscriptions WHERE user_id=?').bind(ctx.owner)])).map((r) => r.results[0] as Record<string, unknown> | undefined);
  const a = await allowance(ctx), s = state(t, ctx).session;
  return c.json({
    learner: { email: ctx.email, timezone: ctx.tz, day: new Date(dayOf(ctx.now, ctx.tz) * 86_400_000).toISOString().slice(0, 10) }, token: { name: ctx.actor === 'you' ? '' : ctx.actor.replace(/^agent:/, '') }, library: { ...library, ideas: (await outline(ctx)).list.length },
    reviews: { all, today: day, last_7_days: week }, new_cards: { daily_limit: 10, presented_today: met?.n }, session: s && { id: s.id, total: s.total, reviewed: s.reviewed, remaining: s.remaining },
    plan: plan ? { status: plan.status, cancel_at_period_end: plan.cancel_at_period_end, access: a.open, trial: plan.customer_ref === '', period_end: iso(a.until), allowance_micros: plan.allowance_micros, allowance_left_micros: Math.max(0, a.left) } : { access: false, trial: false, period_end: '' },
  });
});
on('GET', ['/history', '/agent/history'], 'plan', async (c, ctx) => {
  const q = c.req.query(), after = Number(q.after ?? 0), item = Number(q.item_id ?? 0), limit = Number(q.limit ?? 50); if (![after, item, limit].every((n) => Number.isSafeInteger(n) && n >= 0) || limit < 1 || limit > 200 || (q.item_id !== undefined && !item)) throw new Refusal(400, 'Check the card, cursor and page size.');
  const events = await listed(ctx, after, item, limit); return c.json({ events, next_after: events.at(-1)?.sequence ?? after });
});
on('GET', ['/export'], 'nothing', async (c, ctx) => {
  const format = c.req.query('format') || 'json'; if (!['json', 'md', 'csv'].includes(format)) throw new Refusal(400, 'Use json, md or csv.');
  return c.body(streamed(exported(ctx, format as 'json' | 'md' | 'csv', `${ctx.home}api/v2/export.zip`)), 200, { 'content-type': { json: 'application/json', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8' }[format]!, 'content-disposition': `attachment; filename=scry.${format}`, 'cache-control': 'no-store' });
});

v1.all('*', (c) => c.json({ error: 'That is not here any more. GET /api/v2 lists everything Scry can do now.' }, 404));
