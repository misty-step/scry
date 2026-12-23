import { z } from 'zod';
import { crowded, inside, settle, type Seat } from '../../shared/map.ts';
import { insert } from '../db/changes.ts';
import type { Ctx } from '../env.ts';
import { op } from '../ops/define.ts';
import { remember } from '../talk/alike.ts';

/** Enough ideas to say what a topic is about. */
const SAMPLE = 24;
const numbers = (blob: ArrayBuffer | number[]) => { const b = Uint8Array.from(blob instanceof ArrayBuffer ? new Uint8Array(blob) : blob); return new Float32Array(b.buffer, 0, b.byteLength >> 2); };
function middleOf(vectors: Float32Array[]): Float32Array<ArrayBuffer> {
  const m = new Float32Array(vectors[0]!.length);
  for (const v of vectors) { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; for (let i = 0; i < m.length; i++) m[i] = m[i]! + v[i]! / n; }
  let n = 0; for (const x of m) n += x * x; n = Math.sqrt(n) || 1;
  return m.map((x) => x / n);
}
const alike = (a: Float32Array, b: Float32Array) => { if (a.length !== b.length) return 0; let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; };
/** The three it resembles most, weighed by how far they stand out from the rest. */
function nearest(it: Float32Array, others: Map<string, Float32Array>) {
  const all = [...others].map(([id, m]) => ({ id, s: alike(it, m) })).sort((a, b) => b.s - a.s); if (!all.length) return [];
  const usual = all.reduce((n, o) => n + o.s, 0) / all.length, spread = Math.max(1e-6, all[0]!.s - usual);
  return all.slice(0, 3).map(({ id, s }) => ({ id, weight: Math.max(0.02, (s - usual) / spread) ** 2 }));
}

async function seats(ctx: Ctx): Promise<Seat[]> {
  const all = <T>(sql: string, ...v: unknown[]) => ctx.db.prepare(sql).bind(...v).all<T>().then((r) => r.results);
  const [topics, ideas, kept] = await Promise.all([
    all<{ id: string; kind: string; state: string; title: string }>('SELECT id, kind, state, title FROM topic WHERE owner=? AND deleted_at=0 AND archived_at=0 ORDER BY created_at, position, id', ctx.owner),
    all<{ id: string; topic: string; section: string }>('SELECT id, topic, section FROM idea WHERE owner=? AND deleted_at=0 AND archived_at=0 ORDER BY position, created_at', ctx.owner),
    all<{ topic: string; x: number; y: number; middle: ArrayBuffer | null }>('SELECT topic, x, y, middle FROM seat WHERE owner=? ORDER BY rowid', ctx.owner),
  ]);
  const by = Map.groupBy(ideas, (i) => i.topic), plots = new Map(topics.map((t) => [t.id, inside(t.kind, by.get(t.id) ?? [], t.title)])), had = new Map(kept.map((k) => [k.topic, k]));
  const middles = new Map<string, Float32Array<ArrayBuffer>>(kept.flatMap((k) => (k.middle && plots.has(k.topic) ? [[k.topic, numbers(k.middle)] as const] : [])));
  const stay = kept.filter((k) => plots.has(k.topic)).map((k): Seat => ({ id: k.topic, x: k.x, y: k.y })), moved = new Set(crowded(plots, stay)), fresh = topics.filter((t) => !had.has(t.id));
  // One that has outgrown its place, or came back to find it taken, moves as little as it can. Nothing moves for it.
  let seated = moved.size ? settle(plots, stay.filter((s) => !moved.has(s.id)), stay.filter((s) => moved.has(s.id)).map((s) => ({ id: s.id, was: [s.x, s.y] }))) : stay;
  if (fresh.length) {
    const some = fresh.slice(0, 90).map((t) => t.id);
    const vectors = Map.groupBy(await all<{ topic: string; vector: ArrayBuffer }>(`SELECT topic, vector FROM (SELECT i.topic, l.vector, ROW_NUMBER() OVER (PARTITION BY i.topic ORDER BY i.position) n FROM likeness l JOIN idea i ON i.id=l.idea WHERE i.topic IN (${some.map(() => '?').join(',')})) WHERE n<=${SAMPLE}`, ...some), (v) => v.topic);
    for (const t of fresh) { const v = vectors.get(t.id); if (v?.length) middles.set(t.id, middleOf(v.map((x) => numbers(x.vector)))); }
    const seen = new Map([...middles].filter(([id]) => had.has(id)));
    seated = settle(plots, seated, fresh.map((t) => { const m = middles.get(t.id), near = m ? nearest(m, seen) : []; if (m) seen.set(t.id, m); return { id: t.id, near }; }));
    // A place is only kept once we know what the topic is about. Until then it is a guess that costs nothing to change.
    const unknown = fresh.filter((t) => !middles.has(t.id) && t.state !== 'making').flatMap((t) => (by.get(t.id) ?? []).slice(0, SAMPLE).map((i) => i.id));
    if (unknown.length) ctx.later(remember(ctx, unknown.slice(0, 400)));
  }
  const finished = new Set(topics.filter((t) => t.state !== 'making').map((t) => t.id)), keep = seated.filter((s) => moved.has(s.id) || (!had.has(s.id) && middles.has(s.id) && finished.has(s.id)));
  if (keep.length) ctx.later(ctx.db.batch(keep.map((s) => insert(ctx.db, 'seat', { topic: s.id, owner: ctx.owner, x: s.x, y: s.y, middle: middles.get(s.id)?.buffer ?? null }, 'OR REPLACE'))));
  return seated;
}

const map = op({
  name: 'map', summary: 'Where each topic sits on the map of what someone knows, and how their ideas connect.', reach: 'more', writes: false, free: true,
  detail: 'Topics that resemble each other sit together, and a place does not change once given. `links`: a needs b, or a and b are easily confused.',
  input: z.object({}),
  async run(ctx): Promise<{ seats: Seat[]; links: { a: string; b: string; how: 'needs' | 'like' }[] }> {
    const [at, links] = await Promise.all([seats(ctx), ctx.db.prepare('SELECT a, b, how FROM link WHERE owner=?').bind(ctx.owner).all<{ a: string; b: string; how: 'needs' | 'like' }>()]);
    return { seats: at, links: links.results };
  },
});
export const ops = { map };
