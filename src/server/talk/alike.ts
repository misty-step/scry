/** Meaning: finding ideas by what they are about, and knowing which one a wrong answer really describes. Each idea gets one vector, made when it is first needed. */
import { plain, slips } from '../../shared/judge.ts';
import { bare } from '../../shared/rich.ts';
import type { Found } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import type { Ctx } from '../env.ts';
import { start, type Kind } from '../make/jobs.ts';
import { alike, decide } from '../models/openrouter.ts';

const SIZE = 768, WORDS = SIZE / 32;
/** What a vector is made from. When this no longer matches what is stored, the idea has changed. */
const TEXT = `i.title||': '||i.claim`;
const MISSING = `FROM idea i LEFT JOIN likeness l ON l.idea=i.id WHERE i.owner=? AND i.deleted_at=0 AND (l.words IS NOT ${TEXT} OR l.bits IS NULL)`;
/** Kept together, so that work cut short loses little. And how many ideas someone will wait for, a second or two, before the rest are left for later. */
const BATCH = 48, WAIT = 36;

interface Bare { id: string; text: string }
const unit = (v: Float32Array) => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return Float32Array.from(v, (x) => x / n); };
/** The sign of every number, 32 to a word. Two vectors that share most signs point the same way, and that is quick to count. */
function signs(v: Float32Array): Uint32Array<ArrayBuffer> { const out = new Uint32Array(WORDS); for (let i = 0; i < SIZE; i++) if (v[i]! > 0) out[i >> 5]! |= 1 << (i & 31); return out; }
const bytesOf = (hex: string) => { const out = new Uint8Array(hex.length / 2); for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16); return out; };
const ones = (x: number) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24; };
const chunks = <T>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

async function embed(ctx: Ctx, ideas: Bare[]) {
  for (const some of chunks(ideas, BATCH)) {
    const vectors = await alike(ctx, some.map((i) => i.text));
    await ctx.db.batch(some.map((i, n) => { const v = unit(vectors[n]!); return insert(ctx.db, 'likeness', { idea: i.id, owner: ctx.owner, vector: v.buffer as ArrayBuffer, bits: signs(v).buffer, words: i.text }, 'OR REPLACE'); }));
  }
}
const missing = (ctx: Ctx, n: number) => ctx.db.prepare(`SELECT i.id, ${TEXT} text ${MISSING} ORDER BY i.updated_at DESC LIMIT ${n}`).bind(ctx.owner).all<Bare>().then((r) => r.results);

/** Everything that still needs a vector: twenty thousand ideas take about twenty minutes and three cents. Cut short, it goes on where it was. */
const meanings: Kind = { async run(ctx) { for (let some; (some = await missing(ctx, BATCH * 5)).length;) await embed(ctx, some); } };
export const kinds = { meanings };
const theRest = (ctx: Ctx) => start(ctx, 'meanings', null, {});

/** Who is being caught up right now, so that ten searches in a row do not all pay for the same work. */
const busy = new Map<number, number>();
/** Give every idea that needs one a vector: a few now, the rest in the background. */
async function catchUp(ctx: Ctx) {
  if ((busy.get(ctx.owner) ?? 0) > Date.now() - 30_000) return;
  const need = await missing(ctx, WAIT + 1); if (!need.length) return;
  busy.set(ctx.owner, Date.now());
  const now = embed(ctx, need.slice(0, WAIT)).then(() => (need.length > WAIT ? theRest(ctx) : null)).finally(() => busy.delete(ctx.owner));
  // Whoever asked may stop waiting. What has been started is finished all the same.
  ctx.later(now.catch(() => {})); await now;
}

/** Keep ideas findable by meaning. Nobody has to call this: whatever is missing is made when it is needed. */
export async function remember(ctx: Ctx, ideas: string[]): Promise<void> {
  if (!ideas.length || !ctx.env.OPENROUTER_API_KEY) return;
  if (ideas.length > BATCH * 2) { await theRest(ctx); return; }
  await embed(ctx, (await ctx.db.prepare(`SELECT i.id, ${TEXT} text ${MISSING} AND i.id IN (SELECT value FROM json_each(?))`).bind(ctx.owner, JSON.stringify(ideas)).all<Bare>()).results);
}

/** Everyone's signs, as read last. Plain numbers, so requests may share them; `stamp` tells when they have changed. */
const held = new Map<number, { stamp: string; ids: string[]; bits: Uint32Array }>();
async function all(ctx: Ctx) {
  const now = await ctx.db.prepare('SELECT COUNT(*) n, MAX(rowid) top FROM likeness WHERE owner=?').bind(ctx.owner).first<{ n: number; top: number | null }>(), stamp = `${now!.n}:${now!.top}`, had = held.get(ctx.owner);
  if (had?.stamp === stamp) return had;
  const rows = (await ctx.db.prepare('SELECT idea, hex(bits) bits FROM likeness WHERE owner=? AND bits IS NOT NULL').bind(ctx.owner).all<{ idea: string; bits: string }>()).results, bits = new Uint32Array(rows.length * WORDS);
  rows.forEach((r, n) => bits.set(new Uint32Array(bytesOf(r.bits).buffer), n * WORDS));
  const made = { stamp, ids: rows.map((r) => r.idea), bits };
  held.delete(ctx.owner); held.set(ctx.owner, made); if (held.size > 16) held.delete(held.keys().next().value!);
  return made;
}

/** The ideas nearest in meaning, 1 being the same. Signs find a few hundred among any number, the full vectors put those in order. */
export async function nearest(ctx: Ctx, to: Float32Array, limit: number, also: string[] = []): Promise<{ id: string; like: number }[]> {
  const { ids, bits } = await all(ctx), want = signs(to), apart = new Uint16Array(ids.length);
  for (let i = 0, at = 0; i < ids.length; i++) { let n = 0; for (let w = 0; w < WORDS; w++) n += ones(bits[at++]! ^ want[w]!); apart[i] = n; }
  const some = Array.from(apart.keys()).sort((a, b) => apart[a]! - apart[b]!).slice(0, limit * 4 + 40).map((i) => ids[i]!);
  const rows = (await ctx.db.prepare('SELECT l.idea, hex(l.vector) v FROM likeness l JOIN idea i ON i.id=l.idea WHERE l.idea IN (SELECT value FROM json_each(?)) AND i.owner=? AND i.deleted_at=0 AND i.archived_at=0').bind(JSON.stringify([...some, ...also]), ctx.owner).all<{ idea: string; v: string }>()).results;
  return rows.map((r) => { const v = new Float32Array(bytesOf(r.v).buffer); let s = 0; for (let i = 0; i < SIZE; i++) s += v[i]! * to[i]!; return { id: r.idea, like: s }; }).sort((a, b) => b.like - a.like).slice(0, limit + also.length);
}

// ── Finding ──────────────────────────────────────────────────────────────────

/** Below the first a likeness says nothing: words about something else entirely reach 0.59. At the second it is as good as the word itself. Measured with real vectors on 44 ideas from five topics. */
const FAINT = 0.6, CLEAR = 0.8;
const COMMON = new Set('a an the of in on at to for and or is are was were be do does did i my me we you it its this that what which who how why when where about know with from'.split(' '));
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ies|es|s|ing|ed)$/, '') : w);
const wordsOf = (s: string) => plain(s).split(' ').filter(Boolean);

/** How well one word is met by another, 0 to 1. `s` is its stem. Cheap questions first: this runs a million times for a slip in a large library. */
function meets(w: string, s: string, h: string): number {
  if (h === w) return 1;
  if (h.startsWith(s)) return stem(h) === s ? 0.97 : h.startsWith(w) ? 0.9 : w.length > 2 ? 0.85 : 0;
  if (w.length < 4) return 0;
  if (h.includes(s)) return 0.6;
  // A slip hardly ever changes both of the first two letters.
  return h.length > w.length - 3 && (h[0] === w[0] || h[1] === w[1]) && slips(w, h.length > w.length + 1 ? h.slice(0, w.length + 1) : h) <= (w.length > 7 ? 2 : 1) ? 0.55 : 0;
}
/** How well some words are found in a text, 0 to 1. A slip of the finger still counts for something. */
function spelled(want: string[], text: string): number {
  const have = wordsOf(text); if (!want.length || !have.length) return 0;
  return want.reduce((sum, w) => { const s = stem(w); let best = 0; for (const h of have) { best = Math.max(best, meets(w, s, h)); if (best === 1) break; } return sum + best; }, 0) / want.length;
}

interface Row { id: string; topic: string | null; title: string; text: string; more: string }
async function bySpelling(ctx: Ctx, q: string): Promise<Found[]> {
  const every = wordsOf(q), want = every.some((w) => !COMMON.has(w)) ? every.filter((w) => !COMMON.has(w)) : every; if (!want.length) return [];
  const like = want.slice(0, 8).map((w) => `%${stem(w).replace(/[%_]/g, '')}%`), any = (...columns: string[]) => like.map((_, i) => columns.map((c) => `${c} LIKE ?${i + 2}`).join(' OR ')).join(' OR ');
  const rows = (sql: string, ...v: string[]) => ctx.db.prepare(sql).bind(ctx.owner, ...v).all<Row>().then((r) => r.results), score = (r: Row) => { const t = spelled(want, r.title); return Math.max(plain(r.title) === plain(q) ? 1 : t * 0.95, spelled(want, `${r.title} ${r.text}`) * 0.7, r.more ? spelled(want, r.more) * 0.4 : 0); };
  const IDEAS = 'SELECT id, topic, title, claim text, \'\' more FROM idea WHERE owner=?1 AND deleted_at=0 AND archived_at=0', TOPICS = 'SELECT id, NULL topic, title, about text, \'\' more FROM topic WHERE owner=?1 AND deleted_at=0 AND archived_at=0';
  const [ideas, topics, sources] = await Promise.all([
    rows(`${IDEAS} AND (${any('title', 'claim')}) ORDER BY ${like.map((_, i) => `(title LIKE ?${i + 2})`).join('+')} DESC LIMIT 300`, ...like), rows(TOPICS),
    rows(`SELECT id, topic, title, author text, substr(text, max(1, instr(lower(text), ?${like.length + 2})-80), 240) more FROM source WHERE owner=?1 AND deleted_at=0 AND (${any('title', 'author')} OR instr(lower(text), ?${like.length + 2})) LIMIT 40`, ...like, stem(want.reduce((a, b) => (b.length > a.length ? b : a)))),
  ]);
  const found = (list: Row[], kind: Found['kind']) => list.map((r): Found => ({ id: r.id, kind, title: bare(r.title), text: kind === 'source' ? r.text || r.more.replace(/\s+/g, ' ').trim() : r.text, ...(r.topic ? { topic: r.topic } : {}), score: score(r) }));
  let out = [...found(ideas, 'idea'), ...found(topics, 'topic'), ...found(sources, 'source')].filter((f) => f.score > 0.3);
  // No such name: it may be a slip, or an accent that was left out. A whole sentence is found by its other words, or by its meaning.
  if (want.length < 4 && !out.some((f) => f.score > 0.5)) out = [...out, ...found(await rows(IDEAS), 'idea').filter((f) => f.score > 0.45 && !out.some((o) => o.id === f.id))];
  return out;
}

async function byMeaning(ctx: Ctx, q: string, limit: number): Promise<Found[]> {
  const [vectors] = await Promise.all([alike(ctx, [q]), catchUp(ctx)]), near = (await nearest(ctx, unit(vectors[0]!), limit)).filter((n) => n.like > FAINT); if (!near.length) return [];
  const rows = new Map((await ctx.db.prepare('SELECT id, topic, title, claim FROM idea WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(near.map((n) => n.id))).all<{ id: string; topic: string; title: string; claim: string }>()).results.map((r) => [r.id, r]));
  return near.flatMap(({ id, like }) => { const r = rows.get(id); return r ? [{ id, kind: 'idea' as const, title: bare(r.title), text: r.claim, topic: r.topic, score: Math.min(1, (like - FAINT) / (CLEAR - FAINT)) * 0.9 }] : []; });
}

/** Topics, ideas and sources that match some words, by spelling and by meaning, best first. Works without a model, by spelling alone. */
export async function find(ctx: Ctx, words: string, limit: number): Promise<Found[]> {
  const q = words.trim().slice(0, 300); if (!q) return [];
  const byWord = bySpelling(ctx, q), quick = await byWord;
  // Someone still typing a name has what they want already. Otherwise ask what it means, but do not keep them waiting for it.
  const sure = quick.some((f) => f.score > 0.9) && wordsOf(q).length < 3, late = new Promise<Found[]>((r) => setTimeout(() => r([]), 2500));
  const meant = sure || q.length < 3 ? [] : await Promise.race([byMeaning(ctx, q, limit).catch(() => []), late]), best = new Map(quick.map((f) => [f.id, f]));
  for (const m of meant) { const had = best.get(m.id); best.set(m.id, had ? { ...had, score: Math.min(1, Math.max(had.score, m.score) + Math.min(had.score, m.score) * 0.2) } : m); }
  return [...best.values()].sort((a, b) => b.score - a.score || Number(b.kind === 'topic') - Number(a.kind === 'topic') || a.title.length - b.title.length).slice(0, limit).map((f) => ({ ...f, score: Math.round(f.score * 100) / 100 })).filter((f) => f.score > 0.04);
}

// ── Mixed up ─────────────────────────────────────────────────────────────────

/**
 * How near an answer must come to another idea, and how much nearer than to the one that was asked, before it is worth asking whether it is
 * that one, and how sure the reply must be. Of 51 wrong answers to five topics, 22 described another idea: this names 21 of them, and nothing for the other 29.
 */
const NEAR = 0.6, CLOSER = 0.02, CERTAIN = 0.7;

/** The idea in this person's library that a wrong answer really describes, if there clearly is one. Telling someone they mixed up two things when they did not is worse than saying nothing. */
export async function lookalike(ctx: Ctx, idea: string, said: string): Promise<string | null> {
  const words = said.trim().slice(0, 1000), bare = plain(words).replace(/^(?:it s|its|it is|the|a|an) /, ''); if (!/\p{L}{2}|\d/u.test(words)) return null;
  // Word for word the answer to something else: "Delta" when asked for C.
  const same = (await ctx.db.prepare(`SELECT DISTINCT i.id, i.topic, i.topic=(SELECT topic FROM idea WHERE id=?2) here FROM idea i LEFT JOIN question q ON q.idea=i.id AND q.kind='recall' AND q.state='ready' AND q.deleted_at=0 WHERE i.owner=?1 AND i.id<>?2 AND i.deleted_at=0 AND i.archived_at=0 AND (i.title=?3 COLLATE NOCASE OR q.answer=?3 COLLATE NOCASE OR i.title=?4 COLLATE NOCASE OR q.answer=?4 COLLATE NOCASE) LIMIT 5`).bind(ctx.owner, idea, words.replace(/[.!?\s]+$/, ''), bare).all<{ id: string; here: number }>()).results;
  const here = same.filter((s) => s.here); if (here.length === 1) return here[0]!.id; if (same.length === 1) return same[0]!.id; if (same.length) return null;
  if (bare.split(' ').length < 2) return null;                       // one word that is nobody's answer says too little
  const [vectors] = await Promise.all([alike(ctx, [words]), catchUp(ctx)]), near = await nearest(ctx, unit(vectors[0]!), 5, [idea]), own = near.find((n) => n.id === idea)?.like ?? 0;
  const others = near.filter((n) => n.id !== idea).slice(0, 3); if (!others.length || others[0]!.like < Math.max(NEAR, own + CLOSER)) return null;
  const claims = new Map((await ctx.db.prepare('SELECT id, title, claim FROM idea WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify([idea, ...others.map((o) => o.id)])).all<{ id: string; title: string; claim: string }>()).results.map((r) => [r.id, `${r.title}: ${r.claim}`]));
  const { which } = await decide(ctx, 'sort', { they_were_asked_about: claims.get(idea), they_said: words }, { which: { instructions: 'They gave a wrong answer. Is what they_said a description of one of these other ideas, mistaken for the one they were asked about? Choose an idea only if they_said states what that idea says. Sharing a word or a subject is not enough.', criteria: { ...Object.fromEntries(others.map((o, i) => ['idea_' + (i + 1), claims.get(o.id)!])), none: 'It states none of them: it is vague, simply false, or only about the same subject' } } });
  return which.choice !== 'none' && which.confidence >= CERTAIN ? (others[Number(which.choice.slice(5)) - 1]?.id ?? null) : null;
}
