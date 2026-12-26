/** Giving an answer, changing how it was judged, and taking it back. log.ts turns all three into memory. */
import { plain, shuffled } from '../../shared/judge.ts';
import { DAY, dayStart, nextDay, recallAt } from '../../shared/memory.ts';
import type { Judgement, Outcome, Question, Reply, Result } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import { question as questionOf, shown, type QuestionRow } from '../db/rows.ts';
import { Fault, isAgent, json, newId, type Ctx } from '../env.ts';
import { judge } from '../judge/index.ts';
import { ensureHelp } from '../lesson/ahead.ts';
import { ensureApart, ensureQuestions } from '../make/more.ts';
import { lookalike } from '../talk/alike.ts';
import { moment, overruled, settle, told, verdicts, type Said, type Settled } from './log.ts';
import { lookAgain, mindOf } from './mind.ts';
import { REST } from './planner.ts';
import type { Held } from './schedule.ts';

export interface Given { question: string; reply: Reply; already: boolean; help: number; took: number; because: string; at?: number; via: string; key?: string }
export interface StoredAnswer { id: string; idea: string; question: string; asked: string; at: number; reply: string; outcome: Outcome; judged: string; was: string | null; counts: number; help: number; already: number; void: number; tz: string; expected: number | null; after: string | null }

const NOTHING: Judgement = { outcome: 'miss', parts: [], note: '', by: 'exact', sure: true, ms: 0 };
/** What to show when there is nothing to remember yet: they said they knew it and did not, or it was taken back. */
const blank = (at: number): Held => ({ s: 0, f: 0, d: 5, at, due: at, reps: 0, lapses: 0, misses: 0, solid: false, rung: 2, state: 1, step: 0 });

async function result(ctx: Ctx, a: Pick<StoredAnswer, 'id' | 'idea' | 'question' | 'at' | 'expected'>, q: Pick<Question, 'answer' | 'why'>, judged: Judgement, memory: Held | null, recall: number): Promise<Result> {
  const m = memory ?? blank(ctx.now), start = dayStart(ctx.now, ctx.tz), again = judged.outcome === 'miss' && !!memory && a.at >= start && (await missed(ctx, a.idea, start)) < REST;
  return { ...judged, id: a.id, question: a.question, idea: a.idea, answer: q.answer, why: q.why, at: a.at, recall: { before: a.expected, after: recall }, due: m.due, memory: shown(m)!, ...(again ? { again } : {}) };
}
const missed = async (ctx: Ctx, idea: string, since: number) => (await ctx.db.prepare(`SELECT COUNT(*) n FROM evidence WHERE idea=? AND outcome='miss' AND at>=?`).bind(idea, since).first<number>('n')) ?? 0;
const stored = (ctx: Ctx, where: string, value: string) => ctx.db.prepare(`SELECT * FROM answer WHERE owner=? AND ${where}=?`).bind(ctx.owner, value).first<StoredAnswer>();
const again = async (ctx: Ctx, a: StoredAnswer) => { const m = json<Held | null>(a.after, null); return result(ctx, a, json(a.asked, {} as Question), { ...json(a.judged, NOTHING), outcome: a.outcome }, m, recallAt(m, ctx.now, await mindOf(ctx))); };

export async function give(ctx: Ctx, g: Given): Promise<Result> {
  const { db, owner, now } = ctx, before = g.key ? await stored(ctx, 'key', g.key) : null; if (before) return again(ctx, before);
  const row = await db.prepare('SELECT q.*, i.created_at born FROM question q JOIN idea i ON i.id=q.idea WHERE q.id=? AND q.owner=? AND q.deleted_at=0 AND i.deleted_at=0').bind(g.question, owner).first<QuestionRow & { origin: string; born: number }>();
  if (!row) throw new Fault('not_found', 'That question is gone.', 'Call `study` for the next one.');
  // An agent is given the steps of a sequence mixed, and answers with the numbers it saw.
  const { body } = questionOf(row), dealt = isAgent(ctx) && body.kind === 'order' && g.reply.pick ? shuffled(body.items.length, body.items.join()) : null; if (dealt) g = { ...g, reply: { ...g.reply, pick: g.reply.pick!.map((n) => dealt[n] ?? -1) } };
  // A phone that was offline says when it was answered. Its clock may be wrong, but not by more than there was anything to answer.
  const q = questionOf(row), [first, at] = await Promise.all([judge(ctx, q, g.reply), moment(ctx, Math.max(row.born, Math.min(g.at ?? now, now)))]), judged: Judgement = g.help && first.outcome === 'right' ? { ...first, outcome: 'close' } : first;
  const id = newId('a'), { drawing, ...reply } = g.reply, said = verdicts({ idea: q.idea, kind: q.body.kind }, judged, g.help);
  const evidence = [...said].map(([idea, outcome]): Said => ({ idea, at, answer: id, question: q.id, tz: ctx.tz, outcome, help: g.help, already: g.already ? 1 : 0, main: idea === q.idea }));
  const writes = [
    insert(db, 'answer', { id, owner, idea: q.idea, question: q.id, asked: JSON.stringify(q), at, tz: ctx.tz, reply: JSON.stringify(reply), outcome: judged.outcome, judged: JSON.stringify(judged), counts: 0, help: g.help, already: g.already ? 1 : 0, because: g.because, took: g.took, via: isAgent(ctx) ? ctx.actor : g.via, key: g.key ?? null }),
    db.prepare('UPDATE question SET asked=asked+1, asked_at=MAX(asked_at,?) WHERE id=?').bind(at, q.id),
    db.prepare('DELETE FROM unanswered WHERE owner=? AND idea IN (SELECT value FROM json_each(?))').bind(owner, JSON.stringify([...said.keys()])), lookAgain(ctx),
  ];
  let settled: Map<string, Settled>;
  try { settled = await settle(ctx, evidence, writes); } catch (e) {
    // The same answer sent twice at the same moment: the other one is in.
    const other = g.key ? await stored(ctx, 'key', g.key) : null; if (other) return again(ctx, other); throw e;
  }
  if (drawing) ctx.later(ctx.env.FILES.put(`drawings/${id}`, drawing));
  setOff(ctx, q, id, g.reply, judged, said, settled);
  // A question that tells two apart is best met once.
  const [what, a, b] = row.origin.split(':'); if (what === 'apart' && a && b) ctx.later(ensureApart(ctx, a, b));
  const own = settled.get(q.idea);
  return result(ctx, { id, idea: q.idea, question: q.id, at, expected: own?.around.get(id)?.expected ?? null }, q, judged, own?.memory ?? null, own?.recall ?? 0);
}

/** Words that say they do not know, and nothing else. */
const BLANK = new Set("i i'm im a an the am is it this that of to me don't dont do not know no idea clue have haven't got can't cannot can remember recall say think sure unsure idk dunno forgot forget pass skip nothing none help what sorry really honestly maybe um uh hmm er just blank".split(' '));
const saysSomething = (r: Reply) => (r.how === 'typed' || r.how === 'spoken') && plain(r.text).split(' ').some((w) => w.length > 1 && !BLANK.has(w));

/** What an answer sets off. Nobody waits for any of it. */
function setOff(ctx: Ctx, q: Question, id: string, reply: Reply, judged: Judgement, said: Map<string, Outcome>, settled: Map<string, Settled>): void {
  const soon = nextDay(ctx.now, ctx.tz) + DAY; ctx.later(ensureQuestions(ctx, [...settled].filter(([, s]) => s.memory && s.memory.due < soon).map(([idea]) => idea)));
  for (const [idea, { memory }] of settled) {
    // The second miss in a row, and every second one after that: it needs explaining another way.
    if (said.get(idea) !== 'miss' || !memory?.misses || memory.misses % 2) continue;
    const missing = judged.parts.filter((p) => p.got !== 'yes' && (!p.idea || p.idea === idea)).map((p) => p.says);
    ctx.later(ensureHelp(ctx, idea, { asked: q.prompt, said: reply.text, missing }));
  }
  if (said.get(q.idea) === 'miss' && saysSomething(reply)) ctx.later(mixedUp(ctx, q.idea, id, reply.text));
}
/** What they said belongs to another idea they know. Remember that the two get mixed up, and ask them against each other from now on. */
async function mixedUp(ctx: Ctx, idea: string, answer: string, words: string): Promise<void> {
  const other = await lookalike(ctx, idea, words); if (!other || other === idea) return;
  await ctx.db.batch([
    ctx.db.prepare(`INSERT OR IGNORE INTO link(owner,a,b,how,made_by,created_at) SELECT ?1,?2,?3,'like','scry',?4 WHERE NOT EXISTS (SELECT 1 FROM link WHERE a=?3 AND b=?2 AND how='like')`).bind(ctx.owner, idea, other, ctx.now),
    ctx.db.prepare(`UPDATE answer SET judged=json_set(judged,'$.confusedWith',?) WHERE id=? AND owner=?`).bind(other, answer, ctx.owner),
  ]);
  await ensureApart(ctx, idea, other);
}

/** Look up an owner's answer by server ID (a_…) or client idempotency key, so offline corrections sync cleanly even across restarts. */
export async function findAnswer(ctx: Ctx, ref: string): Promise<StoredAnswer | null> {
  if (!ref) return null;
  return (await stored(ctx, 'id', ref)) ?? (await stored(ctx, 'key', ref));
}

/** Change how an answer was judged, or take it back, however long ago it was. Everything it did to memory is worked out again. */
export async function change(ctx: Ctx, id: string, outcome: Outcome | 'void', also: D1PreparedStatement[] = []): Promise<Result> {
  const a = await findAnswer(ctx, id); if (!a) throw new Fault('not_found', 'That answer is not here.', '`history` lists the ones that are.');
  const q = json(a.asked, {} as Question), first = json(a.was ?? a.judged, NOTHING), kind = q.body?.kind ?? '', back = outcome === 'void', now = back ? told({ ...a, kind }) : overruled(verdicts({ idea: a.idea, kind }, first, a.help), outcome);
  const judged: Judgement = back ? json(a.judged, NOTHING) : { ...first, outcome, by: 'you', parts: outcome === 'right' ? first.parts.map((p) => ({ ...p, got: 'yes' as const })) : first.parts };
  const settled = await settle(ctx, [...now].map(([idea, o]): Said => ({ idea, at: a.at, answer: a.id, question: a.question, tz: a.tz || ctx.tz, outcome: back ? 'void' : o, help: 0, already: a.already, main: idea === a.idea })), [
    back ? ctx.db.prepare('UPDATE answer SET void=1 WHERE id=?').bind(a.id) : ctx.db.prepare('UPDATE answer SET void=0, outcome=?, judged=?, was=COALESCE(was,judged) WHERE id=?').bind(outcome, JSON.stringify(judged), a.id), ...also,
  ]);
  const own = settled.get(a.idea);
  return result(ctx, { ...a, expected: own?.around.get(a.id)?.expected ?? null }, q, judged, own?.memory ?? null, own?.recall ?? 0);
}
