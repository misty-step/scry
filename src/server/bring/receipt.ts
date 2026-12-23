/** What an import did, for the person deciding whether to believe it. */
import type { Brought as Receipt, Earlier } from '../../shared/bring.ts';
import { DAY, standing } from '../../shared/memory.ts';
import type { Memory } from '../../shared/types.ts';
import { Fault, json, type Ctx } from '../env.ts';
import type { AgainPlan, Looked } from './again.ts';
import type { AnkiPlan } from './anki/bring.ts';
import { left as pictures } from './covered.ts';
import { ASKS } from './finish.ts';
import type { Brought } from './hand.ts';
import { broughtIn, leftOut, none, type Tally } from './tally.ts';

/** Missed so large a part of the times it was asked, more than once, and still not known for three weeks. Someone who missed it years ago and knows it now does not keep missing it. */
const MISSED = '1.0*(m.lapses+(m.misses>0))/MAX(1,m.reps)', HARD = `((m.lapses+(m.misses>0)>=2 AND ${MISSED}>=0.3 AND m.s<21) OR m.misses>=2)`;
/** What each part of the work covers of the whole. Notes take most of the time, and what comes with them the rest. */
const SPAN: Record<string, [from: number, to: number]> = { decks: [0.02, 0.05], notes: [0.05, 0.85], topics: [0.02, 0.05], sources: [0.05, 0.1], ideas: [0.1, 0.8], ties: [0.8, 0.84], rest: [0.84, 0.86], media: [0.86, 0.99], pictures: [0.05, 0.95], hard: [0.05, 0.95] };
const tallyOf = (b: { tally: string }): Tally => ({ ...none(), ...json<Partial<Tally>>(b.tally, {}) });

export async function receipt(ctx: Ctx, id: string): Promise<Receipt> {
  const b = await ctx.db.prepare('SELECT b.*, j.state job_state, e.undone_at, e.undo<>\'\' undoes FROM brought b LEFT JOIN job j ON j.id=b.job LEFT JOIN event e ON e.seq=b.event AND e.owner=b.owner WHERE b.id=? AND b.owner=?').bind(id, ctx.owner).first<Brought & { job_state: string | null; undone_at: number | null; undoes: number | null }>();
  if (!b) throw new Fault('not_found', 'There is no such import.', 'Call `imports` for what there is.');
  const plan = json<Partial<AnkiPlan>>(b.plan, {}), tally = tallyOf(b), stopped = b.state === 'running' && b.job_state === 'failed', state = stopped ? 'failed' : b.state, done = state === 'done', whole = done && !b.undone_at;
  const ids = JSON.stringify([...new Set([...(plan.made ?? []), ...(plan.into ? [plan.into] : []), ...Object.values(plan.decks ?? {}).map((d) => d[0]), ...((plan.topics as string[] | undefined) ?? [])])]), [from, to] = SPAN[plan.phase ?? ''] ?? [0, 0];
  // Pictures that waited and have since been read are no longer missing.
  const covered = done && tally.lost.covered ? await pictures(ctx, b.id) : null; if (covered) tally.lost.covered!.n = covered.without;
  const topics = (await ctx.db.prepare('SELECT id, title, (SELECT COUNT(*) FROM idea i WHERE i.topic=t.id AND i.deleted_at=0) ideas FROM topic t WHERE id IN (SELECT value FROM json_each(?)) AND owner=? AND deleted_at=0 ORDER BY position').bind(ids, ctx.owner).all<{ id: string; title: string; ideas: number }>()).results;
  return {
    id: b.id, name: b.name, kind: b.kind, at: b.created_at, state, doing: b.doing, done: b.done, of: b.of, share: done ? 1 : from + (to - from) * (b.of ? Math.min(1, b.done / b.of) : 0), event: b.undoes ? b.event : 0, undone: !!b.undone_at, topics, ideas: tally.ideas, since: tally.since, brought: broughtIn(tally, b.kind), left: leftOut(tally, !!covered?.waits && !b.undone_at),
    error: stopped ? 'It stopped before it was finished. Send the file again: what is here stays, and the rest follows.' : b.error,
    ...(whole && !['scry', 'readwise', 'hard'].includes(b.kind) ? await next(ctx, ids, plan, tally.ideas ? b.created_at : 0) : { minutes: null, hard: null }), knows: whole && !['readwise', 'hard'].includes(b.kind) ? await knows(ctx, ids, tally.ideas && b.kind !== 'scry' ? b.created_at : 0) : null, covered: whole && covered?.waits ? { n: covered.waits, micros: covered.micros } : null, pages: whole && b.kind !== 'scry' ? await pages(ctx, b.created_at) : { n: 0, list: [] },
    looked: whole && b.kind === 'hard' ? await looked(ctx, (plan as Partial<AgainPlan>).looked ?? []) : [],
  };
}

/** Everything brought in, newest first. A daily look at Readwise is not something they did. */
export async function earlier(ctx: Ctx): Promise<Earlier[]> {
  const { results } = await ctx.db.prepare(`SELECT id, name, kind, created_at, state, tally, (SELECT undone_at FROM event e WHERE e.seq=brought.event AND e.owner=brought.owner) undone_at FROM brought WHERE owner=? AND json_extract(plan,'$.quiet') IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 20`).bind(ctx.owner).all<Brought & { undone_at: number | null }>();
  return results.map((b) => ({ id: b.id, name: b.name, kind: b.kind, at: b.created_at, state: b.state, ideas: tallyOf(b).ideas || tallyOf(b).back, undone: !!b.undone_at }));
}

/** What this brought, or, when all of it was here already, what is here of it. */
const THESE = `FROM memory m JOIN idea i ON i.id=m.idea WHERE m.owner=?1 AND i.topic IN (SELECT value FROM json_each(?2)) AND i.archived_at=0 AND i.deleted_at=0 AND (?3=0 OR i.updated_at=?3)`;
async function next(ctx: Ctx, topics: string, plan: Partial<AnkiPlan>, at: number): Promise<Pick<Receipt, 'minutes' | 'hard'>> {
  const [load, hard, prefs] = await Promise.all([
    ctx.db.prepare(`SELECT SUM(1.0/MAX(1,(m.due-m.at)/${DAY}.0)) n ${THESE}`).bind(ctx.owner, topics, at).first<number>('n'),
    ctx.db.prepare(`SELECT i.id, i.title, m.lapses missed, COUNT(*) OVER () n ${THESE} AND ${HARD} AND NOT EXISTS (SELECT 1 FROM question q WHERE q.idea=i.id AND q.origin LIKE 'again:%' AND q.deleted_at=0) ORDER BY ${MISSED} DESC, m.lapses DESC, i.id LIMIT 20`).bind(ctx.owner, topics, at).all<{ id: string; title: string; missed: number; n: number }>(),
    ctx.db.prepare('SELECT minutes FROM prefs WHERE owner=?').bind(ctx.owner).first<number>('minutes'),
  ]);
  const needs = (load ?? 0) / ASKS, list = hard.results;
  return { minutes: needs > 0 ? { needs: Math.max(1, Math.round(needs)), before: Math.round(plan.pace ?? 0), now: prefs ?? 10 } : null, hard: list.length ? { n: list[0]!.n, ideas: list.map(({ id, title, missed }) => ({ id, title, missed })) } : null };
}
/** How much of what came they could say right now, counted the way the library counts. */
async function knows(ctx: Ctx, topics: string, at: number): Promise<Receipt['knows']> {
  const { results } = await ctx.db.prepare(`SELECT m.s, m.f, m.d, m.at, m.reps, m.misses ${THESE} AND m.reps>0 LIMIT 100000`).bind(ctx.owner, topics, at).all<Memory>();
  return results.length ? { now: Math.round(results.reduce((n, m) => n + standing(m, ctx.now), 0)), of: results.length } : null;
}

/** What was found out about each idea that kept being missed. */
async function looked(ctx: Ctx, list: Looked[]): Promise<Receipt['looked']> {
  const titles = new Map((await ctx.db.prepare('SELECT id, title FROM idea WHERE owner=? AND id IN (SELECT value FROM json_each(?)) AND deleted_at=0').bind(ctx.owner, JSON.stringify(list.map((l) => l.id))).all<{ id: string; title: string }>()).results.map((i) => [i.id, i.title]));
  return list.flatMap((l) => (l.says && titles.has(l.id) ? [{ id: l.id, title: titles.get(l.id)!, says: l.says }] : []));
}

/** Prose that came along and that nothing has been made of yet. */
async function pages(ctx: Ctx, at: number): Promise<Receipt['pages']> {
  const rows = (await ctx.db.prepare(`SELECT id, title, length(text)-length(replace(text,' ',''))+1 words, COUNT(*) OVER () n FROM source WHERE owner=? AND added_at=? AND origin LIKE 'page:%' AND topic IS NULL AND deleted_at=0 ORDER BY words DESC LIMIT 12`).bind(ctx.owner, at).all<{ id: string; title: string; words: number; n: number }>()).results;
  return { n: rows[0]?.n ?? 0, list: rows.map(({ id, title, words }) => ({ id, title, words })) };
}
