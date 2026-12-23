/** Looking back: what someone knows, what they answered, and how good the predictions were. */
import { standing } from '../../shared/memory.ts';
import type { Answered, Calibration, Known, Memory } from '../../shared/types.ts';
import { answerRow } from '../db/rows.ts';
import { json, type Ctx } from '../env.ts';
import { ideaRow, topicRow } from '../library/read.ts';
import { learned, mindOf } from './mind.ts';
import { waiting } from './waiting.ts';

type Hidden = { /** About to be asked, so its words are left out */ waiting?: true };
type Slim = [id: string, topic: string, s: number | null, f: number, d: number, at: number, due: number, reps: number, misses: number, solid: number];

/** Topics in their order, and in each what is known best first. Everything is counted; only the first `limit` are named. */
export async function know(ctx: Ctx, { topic, at = ctx.now, limit }: { topic?: string; at?: number; limit: number }): Promise<{ at: number; ideas: (Known & Hidden)[]; known: number; of: number }> {
  const { db, owner } = ctx, [mind, rows] = await Promise.all([mindOf(ctx), db.prepare(`SELECT i.id, i.topic, m.s, m.f, m.d, m.at, m.due, m.reps, m.misses, m.solid FROM topic t CROSS JOIN idea i ON i.topic=t.id AND i.deleted_at=0 AND i.archived_at=0 LEFT JOIN memory m ON m.idea=i.id
    WHERE t.owner=?1 AND t.deleted_at=0 ${topic ? 'AND t.id=?2' : 'AND t.archived_at=0'} ORDER BY t.position, t.created_at, t.id, i.position`).bind(owner, ...(topic ? [topic] : [])).raw<Slim>()]);
  if (topic && !rows.length) await topicRow(ctx, topic);
  const order = new Map<string, number>(); let known = 0;
  const all = rows.map(([id, of, s, f, d, was, due, reps, misses, solid], n) => {
    const m = s === null ? null : ({ s, f, d, at: was, due, reps, misses, solid: !!solid, lapses: 0, rung: 1 } satisfies Memory), recall = standing(m, at, mind); if (!order.has(of)) order.set(of, order.size); known += recall;
    return { id, topic: of, recall, m, n };
  }).sort((a, b) => order.get(a.topic)! - order.get(b.topic)! || b.recall - a.recall || a.n - b.n).slice(0, limit);
  const [words, waits] = await Promise.all([db.prepare('SELECT id, title, claim FROM idea WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(all.map((i) => i.id))).raw<[string, string, string]>(), waiting(ctx)]), said = new Map(words.map((w) => [w[0], w]));
  return {
    at, known: Math.round(known), of: rows.length,
    ideas: all.map(({ id, topic, recall, m }) => { const [, title, claim] = said.get(id)!, hush = waits({ id, ...m }); return { id, title, claim: hush ? '' : claim, topic, recall: Math.round(recall * 1000) / 1000, solid: !!m?.solid, learned: !!m?.reps, due: m?.due ?? 0, ...(hush ? { waiting: true as const } : {}) }; }),
  };
}

type Told = Parameters<typeof answerRow>[0] & { idea: string; title: string; topic: string; reps: number | null; due: number | null };
/** Newest first. The next page begins `before` the last one of this page, so those from the same moment are never split between two. */
export async function history(ctx: Ctx, { idea, topic, before, limit }: { idea?: string; topic?: string; before?: number; limit: number }): Promise<{ answers: (Answered & Hidden)[] }> {
  if (idea) await ideaRow(ctx, idea); else if (topic) await topicRow(ctx, topic);
  // An idea is in one topic, so with both given the idea says enough. Of a word that was spelled, its history says how that one letter went.
  const from = idea ? `(SELECT answer id FROM evidence WHERE idea=?3 UNION SELECT id FROM answer WHERE idea=?3) x CROSS JOIN answer a ON a.id=x.id` : 'answer a', own = idea ? `COALESCE((SELECT e.outcome FROM evidence e WHERE e.idea=?3 AND e.at=a.at AND e.answer=a.id), a.outcome)` : 'a.outcome', which = idea ?? topic;
  const rows = (await ctx.db.prepare(`SELECT a.id, a.idea, a.at, a.asked, a.reply, ${own} outcome, a.judged, a.expected, a.help, i.title, i.topic, m.reps, m.due FROM ${from} CROSS JOIN idea i ON i.id=a.idea LEFT JOIN memory m ON m.idea=a.idea
    WHERE a.owner=?1 AND a.void=0 AND a.at<?2 ${topic && !idea ? 'AND i.topic=?3' : ''} ORDER BY a.at DESC, a.id LIMIT ${limit + 50}`).bind(ctx.owner, before ?? Number.MAX_SAFE_INTEGER, ...(which ? [which] : [])).all<Told>()).results;
  let end = limit; while (end < rows.length && rows[end]!.at === rows[limit - 1]!.at) end++;
  const waits = await waiting(ctx);
  return { answers: rows.slice(0, end).map((r) => { const hush = waits({ id: r.idea, reps: r.reps, due: r.due }), row = answerRow(r), answer = json<{ answer?: string }>(r.asked, {}).answer ?? ''; return { ...row, idea: r.idea, title: r.title, topic: r.topic, answer: hush ? '' : answer, ...(hush ? { said: '', waiting: true as const } : {}) }; }) };
}

/** Every answer that was predicted, grouped by how likely it was thought to be: a bin for each tenth, with that tenth in its middle. */
export async function calibration(ctx: Ctx): Promise<Calibration> {
  const [own, { results: rows }] = await Promise.all([learned(ctx), ctx.db.prepare(`SELECT CAST(expected*10+0.5 AS INTEGER) tenth, COUNT(*) n, SUM(expected) expected, SUM(outcome<>'miss') got FROM evidence INDEXED BY evidence_checked WHERE owner=? AND counts=1 AND expected IS NOT NULL GROUP BY tenth ORDER BY tenth`).bind(ctx.owner).all<{ tenth: number; n: number; expected: number; got: number }>()]);
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0), answers = sum((r) => r.n);
  return { answers, learned: own, expected: answers && sum((r) => r.expected) / answers, actual: answers && sum((r) => r.got) / answers, bins: rows.map((r) => ({ from: Math.max(0, (r.tenth - 0.5) / 10), to: Math.min(1, (r.tenth + 0.5) / 10), expected: r.expected / r.n, actual: r.got / r.n, n: r.n })) };
}
