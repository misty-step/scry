/**
 * The log of answers and the memories made from it.
 *
 * `answer` is what happened. `evidence` is what each answer said about each idea it tested, so that one idea's history can be read in
 * order. `memory` is only the result. After any change to the log, a new answer, an old one overruled, one that comes in late from a
 * phone, `settle` makes the memories it touches again from their evidence. There is no other way to change a memory, so a memory can
 * never disagree with its log.
 */
import { outcomeOf, type JudgedPiece } from '../../shared/judge.ts';
import { recallAt, type Mind } from '../../shared/memory.ts';
import type { Judgement, Outcome } from '../../shared/types.ts';
import { memoryOf, memoryRow, type MemoryRow } from '../db/rows.ts';
import { Fault, json, type Ctx } from '../env.ts';
import { MIND, mindFrom, mindOf, type MindRow } from './mind.ts';
import { dueOf, learn, type Evidence, type Held } from './schedule.ts';

/** What one answer says about one idea. */
export interface Said { idea: string; at: number; answer: string; question: string; tz: string; outcome: Outcome | 'void'; help: number; already: number; /** The question belongs to this idea */ main: boolean }
/** One idea after its log has changed: its memory, and what each answer in the log did to it. */
export interface Settled { memory: Held | null; /** The chance of recalling it now */ recall: number; around: Map<string, { before: Held | null; after: Held | null; expected: number | null }> }

/**
 * What an answer says about each idea it tested: a spelled word about every letter, a recited verse about every line, anything else
 * about the one idea it belongs to.
 */
export function verdicts(q: { idea: string; kind: string }, j: Pick<Judgement, 'outcome' | 'parts'>, help = 0): Map<string, Outcome> {
  const own = Map.groupBy(j.parts.filter((p) => p.idea), (p) => p.idea!), said = new Map<string, Outcome>();
  if (!own.size || (own.size === 1 && own.has(q.idea))) return said.set(q.idea, j.outcome);
  if (!own.has(q.idea)) said.set(q.idea, j.outcome);
  for (const [idea, parts] of own) {
    // A recited line is judged by itself: one slip in it is close, whatever the other lines were.
    const line = q.kind === 'recite' && parts.length === 1 ? (parts[0] as JudgedPiece).outcome : undefined, outcome = line ? (line === 'right' && help ? 'close' : line) : outcomeOf(parts, help > 0);
    said.set(idea, !line && outcome === 'miss' && q.kind === 'recite' && j.outcome === 'close' ? 'close' : outcome);
  }
  return said;
}
/** The same after someone overruled it. What had been judged right stays right; the rest becomes what they say it was. */
export function overruled(first: Map<string, Outcome>, outcome: Outcome): Map<string, Outcome> {
  const off = [...first].filter(([, o]) => o !== 'right').map(([idea]) => idea);
  return new Map([...first].map(([idea, o]) => [idea, !off.length || off.includes(idea) ? outcome : o]));
}

interface IdeaState extends Partial<MemoryRow> { id: string; topic: string; kind: string; keep: number; taught_at: number; lesson: number | null; ours: number | null; base: string | null }
interface EvidenceRow extends Omit<Said, 'main'> { main: number; rev: number }
interface OldAnswer { id: string; idea: string; question: string; at: number; outcome: Outcome; judged: string; was: string | null; kind: string | null; help: number; already: number; void: number; tz: string }

/** The memory a log starts from. `since`: up to when answers are in it already, when that is not simply when it was last asked. */
export type Base = Held & { since?: number };
/** Whether it says anything about what they know. Not once it is taken back, nor for a letter in a word, or a line in a verse, that nobody had taught them yet. */
const speaks = (e: Said, before: Held | null, lesson: number) => e.outcome !== 'void' && (e.main || !!before || (lesson > 0 && lesson <= e.at));
const evidence = (e: Said): Evidence => ({ at: e.at, tz: e.tz, outcome: e.outcome as Outcome, help: e.help > 0, already: e.already > 0 });
const same = (a: Said, b: Said) => a.answer === b.answer && a.at === b.at;
const inOrder = (a: Said, b: Said) => a.at - b.at || (a.answer < b.answer ? -1 : a.answer > b.answer ? 1 : 0);
/** Lines of one text draw the same lot, so that lines learned together go on coming back together. */
const lotOf = (kind: string, topic: string, idea: string) => (kind === 'line' ? topic : idea);

/** Read what is known about some ideas, with evidence for any answers that were never taken apart. `ids` is a JSON list. `was`: how their memories were made, if not the way this person is understood now. */
async function stories(ctx: Ctx, ids: string, was?: Mind) {
  const { db, owner } = ctx, these = 'IN (SELECT value FROM json_each(?1))';
  const [ideas, log, old, minds] = (await db.batch([
    db.prepare(`SELECT i.id, i.topic, i.kind, i.taught_at, (SELECT MIN(x.at) FROM taught x WHERE x.idea=i.id) lesson, t.keep, m.s, m.f, m.d, m.state, m.step, m.at, m.due, m.reps, m.lapses, m.misses, m.solid, m.rung, m.ours, b.held base FROM idea i JOIN topic t ON t.id=i.topic LEFT JOIN memory m ON m.idea=i.id LEFT JOIN base b ON b.idea=i.id WHERE i.id ${these} AND i.owner=?2`).bind(ids, owner),
    db.prepare(`SELECT e.*, a.idea=e.idea main FROM evidence e JOIN answer a ON a.id=e.answer WHERE e.idea ${these} ORDER BY e.idea, e.at, e.answer`).bind(ids),
    db.prepare(`SELECT a.id, a.idea, a.question, a.at, a.outcome, a.judged, a.was, json_extract(a.asked,'$.body.kind') kind, a.help, a.already, a.void, a.tz FROM answer a JOIN memory m ON m.idea=a.idea
      WHERE a.idea ${these} AND m.ours=0 AND NOT EXISTS (SELECT 1 FROM evidence e WHERE e.idea=a.idea AND e.at=a.at AND e.answer=a.id)`).bind(ids),
    db.prepare(MIND).bind(owner),
  ])) as unknown as [{ results: IdeaState[] }, { results: EvidenceRow[] }, { results: OldAnswer[] }, { results: MindRow[] }];
  const byIdea = Map.groupBy(log.results, (e) => e.idea), older = Map.groupBy(old.results, (a) => a.idea), mind = mindFrom(minds.results[0]);
  return { mind, ideas: ideas.results.map((i) => {
    const held = memoryOf(i), lot = lotOf(i.kind, i.topic, i.id), lesson = i.lesson ?? 0, known = byIdea.get(i.id) ?? [];
    const found = (older.get(i.id) ?? []).map((a): Said => ({ idea: i.id, at: a.at, answer: a.id, question: a.question, tz: a.tz || ctx.tz, outcome: a.void ? 'void' : told(a).get(i.id) ?? a.outcome, help: a.was ? 0 : a.help, already: a.already, main: true }));
    const all = [...known.map((e): Said => ({ ...e, main: !!e.main })), ...found].sort(inOrder); const kept = json<Base | null>(i.base, null), { since, ...rest } = kept ?? ({} as Base); let base: Held | null = kept && rest; const foreign = !!held && !i.ours;
    if (held && foreign) {
      // Something other than the log wrote this memory. If the answers explain it, the log is whole. If not, the log starts from here.
      const made = all.reduce<Held | null>((m, e) => (speaks(e, m, lesson) ? learn(lot, m, evidence(e), i.keep, lesson, was ?? mind) : m), null);
      base = made?.reps === held.reps && made.at === held.at && Math.abs(made.s / held.s - 1) < 0.01 ? null : held;
    }
    return { id: i.id, lot, keep: i.keep, taught: i.taught_at, lesson, held, base, from: base ? (foreign ? base.at : since ?? base.at) : 0, foreign, log: all, found, rev: known.reduce((n, e) => n + e.rev, 0) };
  }) };
}
/** What an answer in the log says now, whether or not it was overruled. */
export function told(a: Pick<OldAnswer, 'idea' | 'kind' | 'judged' | 'was' | 'help' | 'outcome'>): Map<string, Outcome> {
  const none: Judgement = { outcome: a.outcome, parts: [], note: '', by: 'exact', sure: true, ms: 0 }, q = { idea: a.idea, kind: a.kind ?? '' };
  return a.was ? overruled(verdicts(q, json(a.was, none), a.help), a.outcome) : verdicts(q, { ...json(a.judged, none), outcome: a.outcome }, a.help);
}

/** Many rows in one statement: `j.value->>0` is the first column. */
const EVIDENCE = 'idea,at,answer,owner,question,tz,outcome,help,already,counts,expected', col = (n: number) => `j.value->>${n}`, cols = (n: number) => Array.from({ length: n }, (_, k) => col(k)).join(',');
const MEMORY = 'idea,owner,s,f,d,state,step,at,due,reps,lapses,misses,solid,rung,ours';

/**
 * Write changes to the log and make every memory they touch again. `changed` is evidence that is new or different; `writes` are the
 * writes that go with it, such as the answer itself. All of it happens at once or not at all. `also` names ideas to make again though
 * no answer changed, because a lesson before the first one came in late.
 */
export async function settle(ctx: Ctx, changed: Said[], writes: D1PreparedStatement[] = [], also: string[] = []): Promise<Map<string, Settled>> {
  const { db, owner } = ctx, ids = JSON.stringify([...new Set([...changed.map((c) => c.idea), ...also])]);
  for (let turn = 0; turn < 8; turn++) {
    const result = new Map<string, Settled>(), revs: Record<string, number> = {}, made: unknown[][] = [], moved: unknown[][] = [], answers: unknown[][] = [], out: D1PreparedStatement[] = turn ? [] : [...writes], after: D1PreparedStatement[] = [], { ideas, mind } = await stories(ctx, ids);
    for (const i of ideas) {
      // After the first turn, what changed is already in the log.
      const news = changed.filter((c) => c.idea === i.id), since = news.length ? Math.min(...news.map((c) => c.at)) : 0, mine = turn ? [] : news;
      const not = (e: Said) => !mine.some((c) => same(e, c)), fresh = new Set([...i.found.filter(not), ...mine]), log = [...i.log.filter(not), ...mine].sort(inOrder), around: Settled['around'] = new Map(); let m = i.base, began = 0;
      for (const e of log) {
        // What was answered before the memory came from elsewhere is in that memory already.
        const before = m, past = !!i.base && e.at <= i.from; if (!past && speaks(e, m, i.lesson)) m = learn(i.lot, m, evidence(e), i.keep, i.lesson, mind);
        const counts = !!m && m.reps > (before?.reps ?? 0) ? 1 : 0, expected = !past && before?.reps ? recallAt(before, e.at, mind) : null; if (counts) began ||= e.at;
        around.set(e.answer, { before, after: m, expected });
        if (fresh.has(e)) made.push([i.id, e.at, e.answer, owner, e.question, e.tz, e.outcome, e.help, e.already, counts, expected]); else if (e.at >= since && !past) moved.push([i.id, e.at, e.answer, counts, expected]);
        if (e.main && e.at >= since && !past) answers.push([e.answer, counts, expected, before && JSON.stringify(before), m && JSON.stringify(m)]);
      }
      if (i.foreign) out.push(i.base ? db.prepare('INSERT OR REPLACE INTO base(idea,owner,held) VALUES(?,?,?)').bind(i.id, owner, JSON.stringify(i.base)) : db.prepare('DELETE FROM base WHERE idea=?').bind(i.id));
      after.push(m ? db.prepare(`INSERT INTO memory(${MEMORY}) VALUES(${MEMORY.replace(/\w+/g, '?')}) ON CONFLICT(idea) DO UPDATE SET ${MEMORY.split(',').slice(1).map((k) => `${k}=excluded.${k}`).join(',')}`).bind(...Object.values(memoryRow(i.id, owner, m)), 1) : db.prepare('DELETE FROM memory WHERE idea=?').bind(i.id));
      after.push(db.prepare('UPDATE taught SET asked=?1 WHERE idea=?2 AND asked<>?1').bind(m ? 1 : 0, i.id));
      // When they first met it: in a lesson, or by knowing it without one, until that answer is taken back.
      const met = i.base ? i.taught : Math.min(i.lesson || began, began || i.lesson); if (met !== i.taught) after.push(db.prepare('UPDATE idea SET taught_at=? WHERE id=?').bind(met, i.id));
      revs[i.id] = i.rev + fresh.size; result.set(i.id, { memory: m, around, recall: recallAt(m, ctx.now, mind) });
    }
    const done = await db.batch<{ idea: string; rev: number }>([...out,
      db.prepare(`INSERT INTO evidence(${EVIDENCE}) SELECT ${cols(11)} FROM json_each(?) j WHERE 1 ON CONFLICT(idea,at,answer) DO UPDATE SET outcome=excluded.outcome, help=excluded.help, already=excluded.already, counts=excluded.counts, expected=excluded.expected, rev=rev+1`).bind(JSON.stringify(made)),
      db.prepare(`UPDATE evidence SET counts=${col(3)}, expected=${col(4)} FROM json_each(?) j WHERE evidence.idea=${col(0)} AND evidence.at=${col(1)} AND evidence.answer=${col(2)}`).bind(JSON.stringify(moved)),
      db.prepare(`UPDATE answer SET counts=${col(1)}, expected=${col(2)}, before=${col(3)}, after=${col(4)} FROM json_each(?) j WHERE answer.id=${col(0)}`).bind(JSON.stringify(answers)),
      ...after, db.prepare('SELECT idea, SUM(rev) rev FROM evidence WHERE idea IN (SELECT value FROM json_each(?)) GROUP BY idea').bind(ids)]);
    // All of that was one step. If the log now holds something that was not there when it was read, another answer got in between: once more, with both.
    if (done.at(-1)!.results.every((r) => r.rev === revs[r.idea])) return result;
  }
  throw new Fault('busy', 'Too many answers about the same idea arrived at once.', 'Send it again in a moment.');
}

/** Due dates follow when a topic is to be kept better or less well than before. True if any had to be worked out again. */
export async function replan(ctx: Ctx, topics: { id: string; keep: number; aimed: number | null }[]): Promise<boolean> {
  const { db, owner } = ctx, moved = topics.filter((t) => t.aimed !== null && t.aimed !== t.keep), unseen = topics.filter((t) => t.aimed === null), mind = moved.length ? await mindOf(ctx) : undefined;
  for (const t of moved) {
    const rows = (await db.prepare(`SELECT m.*, i.kind, (SELECT e.tz FROM evidence e WHERE e.idea=m.idea AND e.counts=1 ORDER BY e.at DESC LIMIT 1) tz FROM idea i JOIN memory m ON m.idea=i.id WHERE i.topic=? AND i.owner=?`).bind(t.id, owner).all<MemoryRow & { idea: string; kind: string; tz: string | null }>()).results;
    for (let n = 0; n < rows.length; n += 4000) await db.prepare(`UPDATE memory SET due=${col(1)} FROM json_each(?) j WHERE memory.idea=${col(0)}`).bind(JSON.stringify(rows.slice(n, n + 4000).map((r) => [r.idea, dueOf(lotOf(r.kind, t.id, r.idea), memoryOf(r)!, t.keep, r.tz || ctx.tz, mind)]))).run();
  }
  if (moved.length || unseen.length) await db.prepare(`INSERT INTO aim(topic,owner,keep) SELECT ${col(0)}, ?2, ${col(1)} FROM json_each(?1) j WHERE 1 ON CONFLICT(topic) DO UPDATE SET keep=excluded.keep`).bind(JSON.stringify([...moved, ...unseen].map((t) => [t.id, t.keep])), owner).run();
  return moved.length > 0;
}

/**
 * Make memories again from their log, now that it is better known how this person remembers. Their answers stand, and so does whatever
 * was predicted at the time. `was` is how the memories were made until now. Does some of them and says how far it got, or '' at the end.
 */
export async function remake(ctx: Ctx, was: Mind, now: Mind, after: string): Promise<string> {
  const ids = (await ctx.db.prepare('SELECT idea FROM memory WHERE owner=? AND idea>? ORDER BY idea LIMIT 400').bind(ctx.owner, after).all<{ idea: string }>()).results.map((r) => r.idea); if (!ids.length) return '';
  const rows = (await stories(ctx, JSON.stringify(ids), was)).ideas.flatMap((i) => {
    if (i.foreign && i.base) return [];                                      // it came from somewhere else, and nothing here says how
    const m = i.log.reduce((m, e) => ((i.base && e.at <= i.from) || !speaks(e, m, i.lesson) ? m : learn(i.lot, m, evidence(e), i.keep, i.lesson, now)), i.base); return m ? [[i.id, m.s, m.f, m.d, m.due, m.at, m.reps]] : [];
  });
  // Unless an answer came in between. That one has made its memory again already.
  await ctx.db.prepare(`UPDATE memory SET s=${col(1)}, f=${col(2)}, d=${col(3)}, due=${col(4)} FROM json_each(?) j WHERE memory.idea=${col(0)} AND memory.at=${col(5)} AND memory.reps=${col(6)}`).bind(JSON.stringify(rows)).run();
  return ids.at(-1)!;
}

/** The first millisecond from `at` in which nothing else happened to this person, so that what came first stays first. A phone whose clock is wrong can send twenty answers with the same time. */
export async function moment(ctx: Ctx, at: number): Promise<number> {
  const taken = new Set((await ctx.db.prepare('SELECT at FROM answer WHERE owner=?1 AND at BETWEEN ?2 AND ?2+999 UNION SELECT at FROM taught WHERE owner=?1 AND at BETWEEN ?2 AND ?2+999').bind(ctx.owner, at).all<{ at: number }>()).results.map((r) => r.at));
  while (taken.has(at)) at++; return at;
}
