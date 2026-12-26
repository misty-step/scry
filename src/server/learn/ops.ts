import { z } from 'zod';
import { MINUTE, nextDay } from '../../shared/memory.ts';
import { Reply, type Calibration, type Did, type Forecast, type Result, type Study } from '../../shared/types.ts';
import { Changes } from '../db/changes.ts';
import { Fault, isAgent, type Ctx } from '../env.ts';
import { ensureLessons } from '../lesson/ahead.ts';
import { topicRow } from '../library/read.ts';
import { ensureQuestions, fixQuestion, writeAhead } from '../make/more.ts';
import { op } from '../ops/define.ts';
import { change, findAnswer, give } from './answers.ts';
import { forecast as forecastOf } from './forecast.ts';
import { moment, settle } from './log.ts';
import * as past from './past.ts';
import { coming, plan, usable } from './planner.ts';
import { read, type Reading } from './read.ts';
import { show, summary, veil } from './steps.ts';

const study = op({
  name: 'study', summary: 'What to do next: ideas to learn and questions to answer, in order.', reach: 'core', writes: false,
  detail: 'A step with do: “learn” is new: tell them its lesson in your own words, let them react, then call `learned`. A step with do: “ask” is a question: put it to them as it stands, one at a time, and send what they said to `answer` word for word. Never answer for them; the answers are kept from you until they have tried. When `steps` is empty, today is done: say what was kept and stop.',
  input: z.object({ n: z.number().int().min(1).max(40).default(6), topic: z.string().optional().describe('Only this topic'), more: z.boolean().default(false).describe('Go past today’s plan because they asked for more'), first: z.string().optional().describe('Begin with this question, if it is still worth asking') }),
  async run(ctx, { n, topic, more, first }): Promise<Study> {
    const r = await read(ctx, { topic, more, first }), asked = plan(r.input), day = topic || more ? plan(r.day) : asked; if (topic && !r.topics.has(topic)) await topicRow(ctx, topic);
    const [steps, today] = await Promise.all([show(ctx, r, asked.slice(0, n)), summary(ctx, r, day, topic)]);
    if (ctx.actor !== 'scry') prepare(ctx, r);
    if (!isAgent(ctx)) return { steps, today };
    // Until these are answered, nothing else tells an agent what the answers are.
    const put = steps.filter((s) => s.do === 'ask').map((s) => s.idea.id);
    if (put.length) await ctx.db.prepare('INSERT INTO unanswered(owner,idea,at) SELECT ?1, value, ?2 FROM json_each(?3) WHERE 1 ON CONFLICT(owner,idea) DO UPDATE SET at=excluded.at').bind(ctx.owner, ctx.now, JSON.stringify(put)).run();
    return { steps: steps.map(veil), today };
  },
});
/** Have what is needed next ready before it is needed: lessons for the next new ideas, questions for whatever has none. */
function prepare(ctx: Ctx, r: Reading): void {
  const next = coming(r.day, 3), bare = r.day.ideas.filter((i) => (i.taught || (i.memory && i.memory.due < nextDay(ctx.now, ctx.tz))) && !i.questions.some(usable)).map((i) => i.id).slice(0, 12);
  ctx.later(ensureLessons(ctx, next));
  if (bare.length) ctx.later(ensureQuestions(ctx, bare));
  // In a long topic that somebody wrote, an idea gets its questions when its turn is near. Without one it would never be taught.
  const unwritten = r.day.ideas.filter((i) => !i.taught && !i.memory && !i.questions.length).map((i) => i.id);
  if (unwritten.length) ctx.later(writeAhead(ctx, unwritten));
}

const learned = op({
  name: 'learned', summary: 'Say that someone has been through an idea’s lesson, so it can be asked.', reach: 'core', writes: true,
  detail: 'Call it once you have taught a step with do: “learn” and they have reacted, never for an idea they have not seen. Then call `study`, which asks about it a little later.',
  input: z.object({ idea: z.string().describe('Idea ID, like i_3f9x2abc7d'), took: z.number().int().min(0).max(3_600_000).default(0).describe('Milliseconds spent on it'), lesson: z.string().optional().describe('Which lesson, if `study` gave one'), at: z.number().int().optional().describe('When, if earlier (Unix ms)') }),
  async run(ctx, { idea, took, lesson, at: when }) {
    const { db, owner, now } = ctx, then = Math.min(when ?? now, now), i = await db.prepare(`SELECT i.taught_at, i.created_at, COALESCE(m.reps,0) reps, EXISTS (SELECT 1 FROM evidence e WHERE e.idea=i.id) said, (SELECT l.id FROM lesson l WHERE l.idea=i.id AND l.purpose='help' AND l.state='ready' AND l.deleted_at=0 AND NOT EXISTS (SELECT 1 FROM taught x WHERE x.idea=i.id AND x.lesson=l.id) ORDER BY l.created_at DESC LIMIT 1) other,
      EXISTS (SELECT 1 FROM taught x WHERE x.idea=i.id AND ABS(x.at-?3)<${MINUTE} AND NOT EXISTS (SELECT 1 FROM evidence e WHERE e.idea=i.id AND e.at>=x.at)) twice
      FROM idea i LEFT JOIN memory m ON m.idea=i.id WHERE i.id=?1 AND i.owner=?2 AND i.deleted_at=0`).bind(idea, owner, then).first<{ taught_at: number; created_at: number; reps: number; said: number; other: string | null; twice: number }>();
    if (!i) throw new Fault('not_found', 'That idea is not here.');
    // The same one sent again, because the reply never arrived: nothing has been asked in between.
    if (i.twice) return { ok: true };
    // Whoever has met an idea before was shown another way of explaining it. Which one, so that it is not shown again.
    const at = await moment(ctx, Math.max(i.created_at, then)), help = i.taught_at > 0 || i.reps > 0;
    const writes = [
      db.prepare('INSERT INTO taught(idea,at,owner,lesson,help,took,asked) VALUES(?,?,?,?,?,?,?)').bind(idea, at, owner, lesson ?? (help ? i.other ?? '' : ''), help ? 1 : 0, took, i.reps ? 1 : 0),
      db.prepare('UPDATE idea SET taught_at=? WHERE id=? AND (taught_at=0 OR taught_at>?1)').bind(at, idea),
    ];
    // A lesson that comes in late may be older than an answer: then that answer counts, or counts differently.
    await db.batch(writes); if (when && (i.reps || i.said)) await settle(ctx, [], [], [idea]);
    return { ok: true };
  },
});

const answer = op({
  name: 'answer', summary: 'Give an answer. Scry judges it, says what was missing, and plans when to ask again.', reach: 'core', writes: true,
  detail: 'Send exactly what the person said in reply.text (how: "spoken" for voice). For a choice send reply.pick with its index, counted from 0, or its words as text. For things to put in order send them as text, first to last, with commas between. Returns the outcome, each part had or missed, the full answer and why.',
  input: z.object({
    question: z.string().describe('Question ID from `study`'), reply: Reply, already: z.boolean().default(false).describe('They said they knew this before any lesson'),
    help: z.number().int().min(0).max(2).default(0).describe('0 none, 1 a hint was given, 2 a second try'), took: z.number().int().min(0).max(3_600_000).default(0).describe('Milliseconds from question to answer'),
    because: z.string().default(''), at: z.number().int().optional().describe('When it was answered, if earlier (Unix ms)'), via: z.enum(['app', 'push', 'offline']).default('app'), key: z.string().max(80).optional().describe('Send the same key again to retry safely'),
  }),
  run: (ctx, input): Promise<Result> => give(ctx, input),
});

const overrule = op({
  name: 'overrule', summary: 'Change how one answer was judged. Always honoured.', reach: 'core', writes: true,
  detail: 'Use when the person says the judgement was wrong, or that a question was unfair (outcome "void" takes the answer back entirely). Any answer, however old. Accepts either the server answer ID (a_…) or the offline idempotency key sent to `answer`.',
  input: z.object({ answer: z.string().describe('Answer ID (a_…) or client idempotency key from `answer`'), outcome: z.enum(['right', 'close', 'miss', 'void']) }),
  run: (ctx, { answer, outcome }): Promise<Result> => change(ctx, answer, outcome),
});

const doubt = op({
  name: 'doubt', summary: 'Say a question is wrong, unclear or unfair. It is not asked again until it is fixed.', reach: 'core', writes: true,
  detail: 'If an answer was just given to it, pass that too (its ID or offline idempotency key): whatever it cost is taken back.',
  input: z.object({ question: z.string().describe('Question ID, like q_7m1c5d9x2a'), answer: z.string().describe('Answer ID (a_…) or client idempotency key from `answer`').optional(), why: z.string().max(500).default('') }),
  async run(ctx, { question, answer, why }): Promise<{ did: Did }> {
    const [q, a] = await Promise.all([ctx.db.prepare('SELECT id FROM question WHERE id=? AND owner=? AND deleted_at=0').bind(question, ctx.owner).first(), answer ? findAnswer(ctx, answer) : null]);
    if (!q) throw new Fault('not_found', 'That question is gone.', 'Call `study` for the next one.');
    if (answer && a?.question !== question) throw new Fault('bad_input', 'That answer was not to this question.', 'Send the ID or key from `answer`, or leave it out.');
    if (a) await change(ctx, a.id, 'void');
    const did = await new Changes(ctx, 'doubt').update('question', question, { state: 'doubted', updated_at: ctx.now }).commit(answer ? 'Taken back, and set aside until it is put right' : 'Set aside until it is put right', question);
    ctx.later(fixQuestion(ctx, question, why));
    return { did };
  },
});

const know = op({
  name: 'know', summary: 'What someone knows right now, and how likely they are to recall each idea.', reach: 'core', writes: false, free: true,
  detail: 'Call this before explaining or teaching something, to build on what they already have. `recall` is a prediction, 0 to 1. Topics come in their order, and in each what they know best comes first. `known` and `of` count every idea, however many are listed. `waiting: true` marks one about to be asked: its claim is left out so that you cannot give it away.',
  input: z.object({ topic: z.string().describe('Topic ID, like t_8k2m4x1q0z').optional(), at: z.number().int().optional().describe('Predict for this moment instead of now (Unix ms), if nothing more were studied'), limit: z.number().int().min(1).max(20_000).default(300).describe('How many to list') }),
  run: (ctx, input) => past.know(ctx, input),
});

const history = op({
  name: 'history', summary: 'Past answers, newest first: what was asked, what was said, how it was judged.', reach: 'more', writes: false, free: true,
  detail: 'For the next page, send the `at` of the last one as `before`. Answers that were taken back are left out.',
  input: z.object({ idea: z.string().describe('Idea ID, like i_3f9x2abc7d').optional(), topic: z.string().describe('Topic ID, like t_8k2m4x1q0z').optional(), before: z.number().int().optional().describe('Only answers older than this (Unix ms)'), limit: z.number().int().min(1).max(200).default(50) }),
  run: (ctx, input) => past.history(ctx, input),
});

const forecast = op({
  name: 'forecast', summary: 'How many minutes a day it takes to keep a topic, or everything, at a chosen strength.', reach: 'more', writes: false, free: true,
  detail: 'Averaged over the next 30 days, or until `by`. Without a topic it is everything being learned. `by.fits` says whether every new idea can be met by then within the minutes they have; if not, `minutes` is what it would take.',
  input: z.object({ topic: z.string().describe('Topic ID, like t_8k2m4x1q0z').optional(), keep: z.number().min(0.5).max(0.99).optional(), by: z.number().int().optional().describe('To be ready by this moment (Unix ms). 0 for no date') }),
  run: (ctx, input): Promise<Forecast> => forecastOf(ctx, input),
});

const calibration = op({
  name: 'calibration', summary: 'How good the predictions have been: expected recall against what happened.', reach: 'more', writes: false, free: true,
  detail: '`expected` and `actual` are shares from 0 to 1 over every answer that was predicted. `bins` splits them by how likely each was thought to be.',
  input: z.object({}),
  run: (ctx): Promise<Calibration> => past.calibration(ctx),
});

export const ops = { study, answer, overrule, learned, doubt, know, history, forecast, calibration };
