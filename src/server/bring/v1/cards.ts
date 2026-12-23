/**
 * The new library, as the first version's tools know it: cards with numbers, in topics with numbers. A card is an idea with the question that
 * asks for it best, and a topic inside a topic is a section. Whatever has no number yet gets one when it is first asked for.
 */
import { DAY, nextDay } from '../../../shared/memory.ts';
import { json, type Ctx } from '../../env.ts';
import { interval } from '../../learn/schedule.ts';
import { ARCHIVED } from './old.ts';

export const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z') : '');
export const LABEL = { right: 'correct', close: 'almost', miss: 'incorrect' } as const;

/**
 * New numbers begin far above any the first version gave or will give. Should people go back to it for a while, it counts on from its own, and
 * what it numbers then must not have been given to something else here.
 */
const FROM = 1_000_000_000, after = (kind: string) => `(SELECT MAX(${FROM - 1},COALESCE(MAX(n),0)) FROM v1_number WHERE kind='${kind}')`;

export async function numbered(ctx: Ctx): Promise<void> {
  const next = (kind: string, from: string) => ctx.db.prepare(`INSERT INTO v1_number(kind,n,owner,id,section) SELECT '${kind}', ${after(kind)}+ROW_NUMBER() OVER (ORDER BY x.at,x.id,x.section), ?1, x.id, x.section FROM (${from}) x WHERE NOT EXISTS (SELECT 1 FROM v1_number v WHERE v.kind='${kind}' AND v.id=x.id AND v.section=x.section)`).bind(ctx.owner);
  await ctx.db.batch([
    next('topic', `SELECT id, '' section, created_at at FROM topic WHERE owner=?1`), next('topic', `SELECT topic id, section, MIN(created_at) at FROM idea WHERE owner=?1 AND section<>'' GROUP BY topic, section`), next('card', `SELECT id, '' section, created_at at FROM idea WHERE owner=?1`),
  ]);
}
/** Numbers for some answers, by answer. */
export async function reviewNumbers(ctx: Ctx, ids: string[]): Promise<Map<string, number>> {
  const list = JSON.stringify(ids), [, rows] = await ctx.db.batch<{ id: string; n: number }>([
    ctx.db.prepare(`INSERT INTO v1_number(kind,n,owner,id) SELECT 'review', ${after('review')}+ROW_NUMBER() OVER (ORDER BY a.at,a.id), ?2, a.id FROM answer a WHERE a.owner=?2 AND a.id IN (SELECT value FROM json_each(?1)) AND NOT EXISTS (SELECT 1 FROM v1_number v WHERE v.kind='review' AND v.id=a.id)`).bind(list, ctx.owner),
    ctx.db.prepare(`SELECT id, n FROM v1_number WHERE kind='review' AND id IN (SELECT value FROM json_each(?))`).bind(list),
  ]);
  return new Map(rows!.results.map((r) => [r.id, r.n]));
}

// ── Cards ────────────────────────────────────────────────────────────────────

interface Row {
  n: number; until: number; was: number; id: string; topic: string; section: string; title: string; claim: string; made_by: string; created_at: number; archived_at: number; deck: string; about: string; state: string; deck_n: number; topic_n: number; pinned: number; missed: number;
  question: string | null; kind: string | null; prompt: string | null; answer: string | null; body: string | null; s: number | null; f: number; d: number; at: number; due: number; reps: number | null; lapses: number | null; misses: number | null; old: string | null; origin: string | null;
}
export interface Card extends Omit<Row, 'reps' | 'prompt' | 'answer'> { reps: number; prompt: string; answer: string; exact: boolean }

/** The question a card is known by: the one that came with it, not one Scry has thought of since. */
export const BEST = `(SELECT x.id FROM question x WHERE x.idea=i.id AND x.deleted_at=0 AND x.state='ready' ORDER BY (x.origin<>'' AND x.origin=i.origin) DESC, x.made_by=i.made_by DESC, CASE x.kind WHEN 'recall' THEN 0 WHEN 'recite' THEN 1 ELSE 2 END, ABS(x.rung-3), x.created_at, x.id LIMIT 1)`;
const number = (which: string, section: string) => `(SELECT ${which}(x.n) FROM v1_number x WHERE x.kind='topic' AND x.id=i.topic AND x.section=${section})`;
/** Every card there is. `?1` is the owner. */
export const LIVE = `FROM idea i JOIN topic t ON t.id=i.topic JOIN v1_number v ON v.kind='card' AND v.id=i.id LEFT JOIN memory m ON m.idea=i.id LEFT JOIN question q ON q.id=${BEST} WHERE i.owner=?1 AND i.deleted_at=0 AND t.deleted_at=0`;
/** When a card is due, in SQL. */
export const DUE = 'CASE WHEN m.reps>0 THEN m.due ELSE MAX(i.created_at,v.until*1000) END';
/** A topic on top with a text in it had two numbers there. The lines went by the inner one. */
export const COLUMNS = `v.n, v.until, v.was, i.id, i.topic, i.section, i.title, i.claim, i.made_by, i.created_at, i.archived_at, t.title deck, t.about, t.state, ${number('MIN', "''")} deck_n, ${number('MAX', 'i.section')} topic_n, ${number('MAX', 'i.section').replace('MAX(x.n)', 'MAX(x.pinned)')}|COALESCE(${number('MAX', "''").replace('MAX(x.n)', 'MAX(x.pinned)')},0) pinned,
  (SELECT COUNT(*) FROM answer a WHERE a.idea=i.id AND a.outcome='miss' AND a.void=0 AND a.counts=1) missed, q.id question, q.kind, q.prompt, q.answer, q.body, m.s, m.f, m.d, m.at, m.due, m.reps, m.lapses, m.misses, (SELECT json_extract(o.raw,'$.card.source') FROM original o WHERE o.idea=i.id) old, (SELECT COALESCE(NULLIF(s.url,''),s.title) FROM cite c JOIN source s ON s.id=c.source WHERE c.idea=i.id LIMIT 1) origin`;

/** The words that ask for a line, with what comes before it in them, because these tools show nothing else. */
function asks(r: Row): string {
  const prompt = r.prompt ?? r.title, body = r.kind === 'recite' ? json<{ before?: string }>(r.body, {}) : null; if (!body) return prompt;
  const name = r.section || r.deck; if (!body.before) return prompt === 'How does it begin?' ? `${name}: how does it begin?` : prompt;
  return prompt === 'How does it go on?' ? `Complete the passage: “${body.before} …”` : `${name}: what follows “${body.before.split('\n').at(-1)}”`;
}
export async function cards(ctx: Ctx, and = '', values: unknown[] = [], order = 'v.n', limit = 200, offset = 0): Promise<Card[]> {
  const rows = (await ctx.db.prepare(`SELECT ${COLUMNS} ${LIVE} ${and} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`).bind(ctx.owner, ...values).all<Row>()).results;
  return rows.map((r) => ({ ...r, reps: r.reps ?? 0, prompt: asks(r), answer: r.answer ?? r.claim, exact: r.kind === 'recite' }));
}
/** One card by its number, `42` or `scry#42`. */
export async function cardOf(ctx: Ctx, n: number): Promise<Card | null> {
  if (!n) return null; const [c] = await cards(ctx, 'AND v.n=?2', [n]); if (c) return c;
  await numbered(ctx); return (await cards(ctx, 'AND v.n=?2', [n]))[0] ?? null;
}

export const dueOf = (c: Pick<Card, 'reps' | 'due' | 'created_at' | 'until'>) => (c.reps ? c.due : Math.max(c.created_at, c.until * 1000));
/** When it was put off to, in seconds. Nothing once it has been asked since. */
export const heldUntil = (c: Pick<Card, 'archived_at' | 'until' | 'was' | 'reps' | 'due'>) => (c.archived_at ? ARCHIVED : c.until && (!c.reps || c.due === Math.max(c.was, c.until * 1000)) ? c.until : 0);
export const lasts = (c: { s: number | null; f: number; d: number }) => (c.s ? interval({ s: c.s, f: c.f, d: c.d }, 0.9) : 0);
export function schedule(c: Pick<Card, 'reps' | 'lapses' | 's' | 'f' | 'd' | 'at' | 'due' | 'created_at' | 'until' | 'archived_at'>, end: number) {
  const due = dueOf(c), days = 1 + Math.floor((due - end) / DAY);
  return { new: !c.reps, state: c.reps ? 'review' : 'new', reps: c.reps, lapses: c.lapses ?? 0, difficulty: c.d ?? 0, stability_days: lasts(c), last_review_at: c.reps ? iso(c.at) : '', due_at: iso(due), due: c.archived_at ? 'archived' : days < 1 ? 'due today' : days === 1 ? 'due tomorrow' : `in ${days} days` };
}
export function shown(c: Card, end: number) {
  const passage = c.old?.startsWith('{') ? json<{ external_id?: string; url?: string } | null>(c.old, null) : null, readwise = passage?.external_id ? passage : null;
  return {
    id: c.n, ref: `scry#${c.n}`, idea: c.section || c.deck, idea_id: c.topic_n, question: c.prompt, answer: c.answer, exact: c.exact, archived: !!c.archived_at, snoozed: !c.archived_at && heldUntil(c) * 1000 >= end, source: readwise ? readwise.url ?? '' : c.old ?? c.origin ?? '',
    ...(readwise ? { readwise, external_id: readwise.external_id } : {}), created_by: readwise ? 'readwise' : c.made_by.startsWith('agent:') ? c.made_by : 'learner', created_at: iso(c.created_at), schedule: schedule(c, end),
  };
}

// ── Topics ───────────────────────────────────────────────────────────────────

export interface Place { id: number; parent_id: number | null; title: string; summary: string; pinned: boolean; items: number; due: number; level: number; state: 'Queued' | 'Learning' | 'Mastering'; number: string }
export interface Spot { topic: string; section: string; near: number[] }
/** Every topic and section with something in it, in the order they were made. `at` says where each one is in the new library. */
export async function outline(ctx: Ctx): Promise<{ list: Place[]; at: Map<number, Spot> }> {
  const end = nextDay(ctx.now, ctx.tz); await numbered(ctx);
  const [places, ideas] = (await ctx.db.batch([
    ctx.db.prepare(`SELECT v.n, v.id topic, v.section, v.pinned, v.near, t.title, t.about FROM v1_number v JOIN topic t ON t.id=v.id WHERE v.kind='topic' AND v.owner=? AND t.deleted_at=0 ORDER BY v.n`).bind(ctx.owner),
    ctx.db.prepare(`SELECT i.topic, i.section, i.created_at, i.archived_at, v.until, m.s, m.f, m.d, m.due, COALESCE(m.reps,0) reps, m.misses FROM idea i JOIN topic t ON t.id=i.topic JOIN v1_number v ON v.kind='card' AND v.id=i.id LEFT JOIN memory m ON m.idea=i.id WHERE i.owner=? AND i.deleted_at=0 AND t.deleted_at=0`).bind(ctx.owner),
  ])) as unknown as [{ results: { n: number; topic: string; section: string; pinned: number; near: string; title: string; about: string }[] }, { results: (Card & { topic: string })[] }];
  const inside = Map.groupBy(ideas.results, (i) => i.topic), first = new Map<string, number>(), at = new Map<number, Spot>(), list: (Place & { deck: number })[] = [];
  for (const p of places.results) if (!p.section && !first.has(p.topic)) first.set(p.topic, p.n);
  for (const p of places.results) {
    const deck = first.get(p.topic) ?? p.n, top = deck === p.n, all = (inside.get(p.topic) ?? []).filter((i) => top || i.section === p.section); if (p.section && !all.length) continue;
    const levels = all.map((i): number => { const days = lasts(i); return !i.reps ? 0 : days < 2 ? 1 : days < 7 || i.misses ? 2 : days < 21 ? 3 : days < 60 ? 4 : 5; }), begun = all.some((i) => i.reps), low = Math.min(...levels), mean = Math.trunc(levels.reduce((a, b) => a + b, 0) / (levels.length || 1)), done = begun && low >= 4;
    at.set(p.n, { topic: p.topic, section: p.section, near: json<number[]>(p.near, []) });
    list.push({ id: p.n, parent_id: top ? null : deck, title: p.section || p.title, summary: top ? p.about : '', pinned: !!p.pinned, items: all.length, due: all.filter((i) => !i.archived_at && dueOf(i) < end).length, level: !begun ? 0 : done ? mean : Math.max(1, Math.min(3, mean)), state: !begun ? 'Queued' : done ? 'Mastering' : 'Learning', number: '', deck });
  }
  return { list: list.sort((a, b) => a.deck - b.deck || Number(!!a.parent_id) - Number(!!b.parent_id) || a.id - b.id).map(({ deck: _, ...p }, n) => ({ ...p, number: String(n + 1) })), at };
}
