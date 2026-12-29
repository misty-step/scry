/** Keeping an idea worth asking about for years: new wordings before the old ones run out, pairs told apart, doubted questions put right. */
import { plain } from '../../shared/judge.ts';
import { DAY, dayStart } from '../../shared/memory.ts';
import { Changes, insert } from '../db/changes.ts';
import type { QuestionRow } from '../db/rows.ts';
import type { Ctx } from '../env.ts';
import { unasked } from '../models/meter.ts';
import { ROUTES } from '../models/routes.ts';
import type { Draft } from './ask.ts';
import { same, type Asks } from './check.ts';
import { cold } from './cold.ts';
import { start, type Kind, type Work } from './jobs.ts';
import { draw } from './place.ts';
import { anew, memberOf, rosterOf, telling } from './set.ts';
import { twins } from './twins.ts';
import { briefOf, compose, doubts, drafted, row, type Brief } from './write.ts';

/** Most ideas given new questions for one person in one day, at about two cents each. Three for each, so this is enough for some twenty visits a day. Beyond that the old ones do once more. */
const DAILY = 6;
const spare = async (ctx: Ctx) => (await unasked(ctx)) >= ROUTES.reword.hold && ((await ctx.db.prepare(`SELECT COUNT(*) n FROM job WHERE owner=? AND kind IN ('fresh','apart') AND created_at>=?`).bind(ctx.owner, dayStart(Date.now(), ctx.tz)).first<number>('n')) ?? 0) < DAILY;

const marks = (ids: string[]) => ids.map(() => '?').join(',');
interface Short { id: string; topic: string; claim: string; rung: number; set: number }
/** Those that have been recalled and have nothing unseen left to ask on the rung they stand on or the one beside it, and those with nothing left to ask at all. Questions that tell two ideas apart are kept for that. Lines and curated studio questions are never reworded. */
const short = (ctx: Ctx, ids: string[]) => ctx.db.prepare(`SELECT i.id, i.topic, i.claim, COALESCE(m.rung,1) rung, EXISTS(SELECT 1 FROM roster r WHERE r.topic=i.topic) "set" FROM idea i LEFT JOIN memory m ON m.idea=i.id
  WHERE i.owner=? AND i.id IN (${marks(ids)}) AND i.kind<>'line' AND i.origin NOT LIKE 'overmind:%' AND i.deleted_at=0 AND i.archived_at=0
    AND NOT EXISTS(SELECT 1 FROM question q WHERE q.idea=i.id AND q.state='ready' AND q.deleted_at=0 AND q.origin NOT LIKE 'apart:%' AND (COALESCE(m.reps,0)=0 OR (q.asked=0 AND ABS(q.rung-m.rung)<=1)))`).bind(ctx.owner, ...ids).all<Short>().then((r) => r.results);

/** Have fresh wordings and situations ready before an idea runs out of questions near the rung it is on. Only for ideas that are asked again by tomorrow: until then they may not be needed. Cheap to call often: it does nothing unless they are needed. */
export async function ensureQuestions(ctx: Ctx, ideas: string[]): Promise<void> {
  if (!ideas.length) return;
  for (const i of await short(ctx, ideas)) if (!(i.set && (await fromRoster(ctx, i))) && (await spare(ctx))) await start(ctx, 'fresh', null, { idea: i.id });
  await drawAhead(ctx, ideas);
}

/** A set has all it needs to ask about its members in other ways, for nothing. False when this is not one of them. */
async function fromRoster(ctx: Ctx, i: Short): Promise<boolean> {
  const r = await rosterOf(ctx, i.topic), m = memberOf(r, i); if (!r || !m) return false;
  const had = (await ctx.db.prepare(`SELECT kind, rung, prompt, body, asked, state FROM question WHERE idea=? AND deleted_at=0 AND origin NOT LIKE 'apart:%'`).bind(i.id).all<Pick<QuestionRow, 'kind' | 'rung' | 'prompt' | 'body' | 'asked' | 'state'>>()).results; if (had.some((q) => q.state === 'ready' && !q.asked && q.rung > i.rung && q.rung > 3)) return true;
  const known = new Set((await ctx.db.prepare('SELECT id, claim FROM idea WHERE topic=? AND taught_at>0 AND deleted_at=0').bind(i.topic).all<{ id: string; claim: string }>()).results.filter((x) => memberOf(r, x)).map((x) => x.id));
  const made = anew(r, m, i.rung, known, had.map((q) => ({ prompt: q.prompt, body: q.body }))); if (made.length) await ctx.db.batch(made.map((d, k) => insert(ctx.db, 'question', row(ctx, i.id, d, 'set', Date.now() + k))));
  return true;
}

/** Pictures for what is about to be learned, in a topic too long to draw all at once. A sheet that failed today is not tried again until tomorrow. */
async function drawAhead(ctx: Ctx, ideas: string[]): Promise<void> {
  const { results } = await ctx.db.prepare(`SELECT DISTINCT i.topic FROM idea i WHERE i.owner=?1 AND i.id IN (${ideas.map((_, n) => '?' + (n + 3)).join(',')})
    AND EXISTS(SELECT 1 FROM (SELECT scene, picture FROM idea x WHERE x.topic=i.topic AND x.deleted_at=0 AND x.archived_at=0 AND x.taught_at=0 ORDER BY x.position LIMIT 4) WHERE scene<>'' AND picture IS NULL)
    AND NOT EXISTS(SELECT 1 FROM job j WHERE j.topic=i.topic AND j.kind='picture' AND (j.state IN ('waiting','running') OR (j.state='failed' AND j.created_at>?2)))`).bind(ctx.owner, Date.now() - DAY, ...ideas).all<{ topic: string }>();
  for (const t of results) await draw(ctx, t.topic, { ahead: true });
}

/** Lessons and questions for ideas whose turn is near, in a topic somebody wrote that is too long to have it all written at once. What failed today is not tried again until tomorrow. */
export async function writeAhead(ctx: Ctx, ideas: string[]): Promise<void> {
  const { results } = await ctx.db.prepare(`SELECT i.id, i.topic, i.title FROM idea i WHERE i.owner=?1 AND i.id IN (SELECT value FROM json_each(?2)) AND i.kind<>'line' AND i.origin NOT LIKE 'overmind:%' AND i.deleted_at=0 AND i.archived_at=0 AND NOT EXISTS(SELECT 1 FROM question q WHERE q.idea=i.id AND q.deleted_at=0)
    AND NOT EXISTS(SELECT 1 FROM job j, json_each(j.input,'$.ideas') e WHERE j.topic=i.topic AND j.kind='write' AND e.value=i.id AND (j.state IN ('waiting','running') OR j.created_at>?3)) ORDER BY i.position LIMIT 6`).bind(ctx.owner, JSON.stringify(ideas), Date.now() - DAY).all<{ id: string; topic: string; title: string }>();
  for (const i of results) await start(ctx, 'write', i.topic, { ideas: [i.id] }, 1, `Writing ${i.title}`);
}

// ── New wordings ─────────────────────────────────────────────────────────────

/** Which rungs to write on, for someone standing on each: enough for this one, and one for where they go next. */
const NEXT: Record<number, number[]> = { 1: [1, 1, 2], 2: [2, 2, 3], 3: [3, 3, 4], 4: [4, 5, 5], 5: [5, 5, 5] };
const FRESH = (rungs: number[]) => `They have recalled this before. Write ${rungs.length} new questions for later visits, on rungs ${rungs.join(', ')}, in that order. Each must be unlike everything in asked_before: another situation, another way in, another cue, never the same question in other words. ${rungs.includes(5) ? 'Every question on rung 5 is a situation nobody has described to them before, from a different part of life than the ones already asked, in which knowing this decides something. ' : ''}They must be answerable from the lesson alone.`;

const askedOf = (ctx: Ctx, idea: string) => ctx.db.prepare(`SELECT * FROM question WHERE idea=? AND owner=? AND deleted_at=0 ORDER BY created_at`).bind(idea, ctx.owner).all<QuestionRow>().then((r) => r.results);
const seen = (had: QuestionRow[]) => ({ asked_before: had.slice(-24).map((q) => ({ rung: q.rung, prompt: q.prompt, answer: q.answer })) });
/** What to write from: its lesson, or for something brought in without one, whatever is known about it. */
const lessonOf = (b: Brief, had: QuestionRow[]) => b.idea.text || [b.idea.claim, ...had.slice(0, 6).map((q) => `${q.prompt} ${q.answer}`)].filter(Boolean).join('\n');
const quotesOf = async (ctx: Ctx, idea: string) => (await ctx.db.prepare('SELECT quote FROM cite WHERE idea=? AND quote<>? LIMIT 3').bind(idea, '').all<{ quote: string }>()).results.map((c) => c.quote).join('\n');

/** Only those that nothing is wrong with, that are really new, and that someone who has not seen the lesson can answer. */
async function sound(ctx: Ctx, b: Brief, drafts: (Draft | null)[], had: Asks[], passage: string): Promise<Draft[]> {
  const clean = drafts.filter((d) => d !== null).filter((d) => !doubts(d, b.idea).length), twin = await twins(ctx, clean, had), good = clean.filter((d, n) => !twin[n] && !clean.slice(0, n).some((o) => same(o, d)));
  const failed = new Set((await cold(ctx, good, passage).catch(() => [])).map((f) => f.n)); return good.filter((_, n) => !failed.has(n));
}

export const fresh: Kind = {
  async run(ctx, { input }: Work<{ idea: string }>) {
    const [i] = await short(ctx, [input.idea]), b = i && (await briefOf(ctx, input.idea)); if (!i || !b) return;
    const had = await askedOf(ctx, i.id), rungs = NEXT[i.rung] ?? NEXT[3]!, quotes = await quotesOf(ctx, i.id);
    const made = await compose(ctx, b, FRESH(rungs), { ...seen(had), ...(quotes ? { the_source_says: quotes } : {}) }, 'reword', lessonOf(b, had));
    const good = await sound(ctx, b, made.map((d, n) => d && { ...d, rung: rungs[n] ?? d.rung }), had, [lessonOf(b, had), quotes].filter(Boolean).join('\n'));
    if (good.length) await ctx.db.batch(good.map((d, k) => insert(ctx.db, 'question', row(ctx, i.id, d, 'fresh', Date.now() + k))));
  },
};

// ── Telling two apart ────────────────────────────────────────────────────────

/** Two ideas keep being mixed up: write questions that can only be answered by telling them apart. Stored on idea `a` with origin `apart:<a>:<b>` and on `b` with `apart:<b>:<a>`. */
export async function ensureApart(ctx: Ctx, a: string, b: string): Promise<void> {
  if (a === b) return;
  const { results } = await ctx.db.prepare(`SELECT i.id, i.kind, (SELECT COUNT(*) FROM question q WHERE q.idea=i.id AND q.state='ready' AND q.deleted_at=0 AND q.asked=0 AND q.origin=CASE WHEN i.id=?2 THEN ?4 ELSE ?5 END) unseen FROM idea i WHERE i.owner=?1 AND i.id IN (?2,?3) AND i.origin NOT LIKE 'overmind:%' AND i.deleted_at=0`)
    .bind(ctx.owner, a, b, `apart:${a}:${b}`, `apart:${b}:${a}`).all<{ id: string; kind: string; unseen: number }>();
  if (results.length < 2 || results.some((i) => i.kind === 'line') || results.every((i) => i.unseen) || !(await spare(ctx))) return;
  const [x, y] = [a, b].sort(); await start(ctx, 'apart', null, { a: x, b: y });
}

const APART = `They keep mixing this up with the idea in mixed_up_with. Write two questions that someone who mixes them up gets wrong, and someone who can tell them apart gets right. The right answer to both is this idea, or follows from it; the tempting wrong answer is the other one.
First, on rung 2, ask "choose": a concrete case with the one detail that is true of this and false of the other. Its three choices include both.
Second, on rung 4, ask "say": a situation, unlike the first, in which that same difference decides the answer.
Name the detail, never the difference. Do not say that the two are often confused.`;
export const apart: Kind = {
  async run(ctx, { input }: Work<{ a: string; b: string }>) {
    for (const [mine, other] of [[input.a, input.b], [input.b, input.a]] as const) {
      const origin = `apart:${mine}:${other}`; if (await ctx.db.prepare(`SELECT 1 FROM question WHERE idea=? AND origin=? AND state='ready' AND deleted_at=0 AND asked=0`).bind(mine, origin).first()) continue;
      const [b, rival] = await Promise.all([briefOf(ctx, mine), briefOf(ctx, other)]); if (!b || !rival) return;
      const had = await askedOf(ctx, mine), r = b.idea.topic === rival.idea.topic ? await rosterOf(ctx, b.idea.topic) : null, [m, o] = [b.idea, rival.idea].map((x) => memberOf(r, x));
      const good = r && m && o ? telling(r, m, o) : await sound(ctx, b, await compose(ctx, b, APART, { mixed_up_with: { title: rival.idea.title, claim: rival.idea.claim, lesson: rival.idea.text }, ...seen(had) }, 'check', lessonOf(b, had)), had, `${lessonOf(b, had)}\n\n${rival.idea.text || rival.idea.claim}`);
      if (good.length) await ctx.db.batch(good.slice(0, 3).map((d, k) => insert(ctx.db, 'question', row(ctx, mine, d, origin, Date.now() + k))));
    }
  },
};

// ── Putting right ────────────────────────────────────────────────────────────

/** Someone doubted a question. Rewrite it from its lesson, or retire it when nothing better can be asked. */
export async function fixQuestion(ctx: Ctx, question: string, why: string): Promise<void> { await start(ctx, 'fix', null, { question, why: why.slice(0, 500) }); }

const FIX = (why: string) => `Someone was asked this question and says it is wrong, unclear or unfair${why ? '. Their reason is in complaint' : ''}. They are usually right. Write one better question on the same rung, about the same thing, that nobody could object to for that reason. If the complaint is that the lesson itself is mistaken, or the idea cannot fairly be asked about this way, return its prompt empty.`;
export const fix: Kind = {
  async run(ctx, { input }: Work<{ question: string; why: string }>) {
    const q = await ctx.db.prepare(`SELECT * FROM question WHERE id=? AND owner=? AND state='doubted' AND deleted_at=0`).bind(input.question, ctx.owner).first<QuestionRow>(), b = q && (await briefOf(ctx, q.idea)); if (!q || !b) return;
    const old = drafted(q), others = (await askedOf(ctx, q.idea)).filter((x) => x.id !== q.id), quotes = await quotesOf(ctx, q.idea), lesson = lessonOf(b, others), found = doubts(old, b.idea);
    // Words to know by heart are never put another way. A line that is wrong is for its owner to correct.
    let better: Draft | undefined;
    if (b.idea.kind !== 'line') for (let round = 0; round < 2 && !better; round++) {
      const [d] = await compose(ctx, b, FIX(input.why), { doubted: { rung: q.rung, prompt: q.prompt, answer: q.answer, ...(old.body.kind === 'choose' ? { choices: old.body.options.map((o) => o.text) } : {}) }, complaint: input.why, ...(found.length ? { also_wrong_with_it: found } : {}), ...seen(others), ...(quotes ? { the_source_says: quotes } : {}) }, 'check', lesson);
      if (!d) break;
      better = (await sound(ctx, b, [{ ...d, rung: q.rung }], [q, ...others], [lesson, quotes].filter(Boolean).join('\n')))[0];
    }
    const c = new Changes(ctx, 'fix'), at = Date.now(), about = `“${b.idea.title}”`;
    if (better) { const r = row(ctx, q.idea, better); await c.update('question', q.id, { kind: r.kind, prompt: r.prompt, body: r.body, answer: r.answer, parts: r.parts, why: r.why, media: r.media, model: r.model, state: 'ready', asked: 0, asked_at: 0, updated_at: at }).commit(`Rewrote a question about ${about}`, q.idea); return; }
    await c.update('question', q.id, { state: 'retired', updated_at: at }).commit(`Dropped a question about ${about}`, q.idea);
  },
  /** Nobody could look at it. It stays out of the way, as they asked. */
  async gaveUp() {},
};
