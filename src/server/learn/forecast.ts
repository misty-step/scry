/** What a topic, or everything, will cost in minutes a day. The sums are in ahead.ts; this finds what they need. */
import { dayOf, startOf } from '../../shared/memory.ts';
import type { Forecast, IdeaKind, QuestionKind, TopicKind } from '../../shared/types.ts';
import type { Ctx } from '../env.ts';
import { topicRow } from '../library/read.ts';
import { ahead, type Ahead, type Coming, type Upheld } from './ahead.ts';
import { replan } from './log.ts';
import { mindOf } from './mind.ts';
import { pace, type Answered } from './pace.ts';
import { inTurn, type PlanTopic } from './planner.ts';
import { LATELY } from './read.ts';

const MONTH = 30, /** For a date further off than this, whether they are well on the way by then. */ FAR = 45, LEVELS = [0.8, 0.9, 0.95];
/** Of a very large library every second, third or tenth memory is followed, and stands for that many. */
const MOST = 5000;

type Slim = [topic: string, kind: IdeaKind, s: number, f: number, d: number, at: number, due: number, reps: number, state: number, step: number, rung: number, times: number];
const SLIM = 'SELECT i.topic, i.kind, m.s, m.f, m.d, m.at, m.due, m.reps, m.state, m.step, m.rung', HERE = 'i.deleted_at=0 AND i.archived_at=0';

export async function forecast(ctx: Ctx, o: { topic?: string; keep?: number; by?: number }): Promise<Forecast> {
  const { db, owner, now, tz } = ctx, only = o.topic ?? '', today = dayOf(now, tz);
  const topics = (await db.prepare(`SELECT t.id, t.kind, t.keep, t.position, t.by, a.keep aimed FROM topic t LEFT JOIN aim a ON a.topic=t.id WHERE t.owner=?1 AND t.deleted_at=0 AND ((t.archived_at=0 AND t.state='learning') OR t.id=?2)`).bind(owner, only).all<PlanTopic & { kind: TopicKind; aimed: number | null }>()).results, mine = topics.filter((t) => !only || t.id === only);
  if (only && !mine.length) await topicRow(ctx, only);
  await replan(ctx, topics);

  const date = o.by ?? (only ? mine[0]!.by : 0), dated = date > now, nights = Math.max(1, dayOf(date, tz) - today), end = dated ? Math.min(nights, FAR) : MONTH, ids = JSON.stringify(topics.map((t) => t.id));
  // A few hundred of the ideas are enough to say what kinds of question there are.
  const some = `(SELECT i.id, i.kind FROM json_each(?1) t CROSS JOIN idea i ON i.id IN (SELECT i.id FROM idea i WHERE i.topic=t.value AND ${HERE} LIMIT ${only ? 300 : Math.ceil(600 / Math.max(1, topics.length))})) i CROSS JOIN question q ON q.idea=i.id AND q.state='ready' AND q.deleted_at=0 AND q.origin NOT LIKE 'apart:%'`;
  const [prefs, answers, lessons, fresh, kinds, held, others, mind] = await Promise.all([
    db.prepare('SELECT minutes FROM prefs WHERE owner=?').bind(owner).first<{ minutes: number }>(),
    db.prepare(LATELY.answers).bind(owner).all<Answered>(), db.prepare(LATELY.lessons).bind(owner).all<{ took: number; kind: IdeaKind }>(),
    db.prepare(`SELECT i.topic, i.kind, COUNT(*) n FROM json_each(?) t CROSS JOIN idea i INDEXED BY idea_fresh ON i.topic=t.value WHERE i.taught_at=0 AND ${HERE} AND NOT EXISTS (SELECT 1 FROM memory m WHERE m.idea=i.id) GROUP BY i.topic, i.kind ORDER BY MIN(i.position)`).bind(ids).all<{ topic: string; kind: IdeaKind; n: number }>(),
    db.prepare(`WITH a AS (SELECT i.id, i.kind of, q.kind, q.rung FROM ${some}) SELECT of, kind, rung, COUNT(*) n, (SELECT COUNT(DISTINCT b.id) FROM a b WHERE b.of=a.of) ideas FROM a GROUP BY 1, 2, 3`).bind(ids).all<{ of: IdeaKind; kind: QuestionKind; rung: number; n: number; ideas: number }>(),
    // All of what is asked about, because at another strength any of it could come due.
    only ? db.prepare(`${SLIM}, 1 FROM idea i CROSS JOIN memory m ON m.idea=i.id WHERE i.topic=? AND ${HERE} AND m.reps>0`).bind(only).raw<Slim>()
      : db.prepare(`WITH k(every) AS (SELECT MAX(1, COUNT(*)/${MOST}) FROM memory WHERE owner=?1) ${SLIM}, k.every FROM k CROSS JOIN memory m CROSS JOIN idea i ON i.id=m.idea WHERE m.owner=?1 AND m.rowid%k.every=0 AND m.reps>0 AND ${HERE} AND i.topic IN (SELECT value FROM json_each(?2))`).bind(owner, ids).raw<Slim>(),
    // Of the rest only what comes due by then. It takes its share of the day first.
    only ? db.prepare(`${SLIM}, 1 FROM memory m INDEXED BY memory_due CROSS JOIN idea i ON i.id=m.idea WHERE m.owner=?1 AND m.due<?2 AND m.reps>0 AND ${HERE} AND i.topic<>?3 AND i.topic IN (SELECT value FROM json_each(?4))`).bind(owner, startOf(today + end, tz), only, ids).raw<Slim>() : [],
    mindOf(ctx),
  ]);

  const byTopic = Map.groupBy([...held, ...others], (r) => r[0]);
  const coming: Coming = {
    minutes: prefs?.minutes ?? 10, pace: pace(answers.results, lessons.results), mind, asks: kinds.results,
    topics: inTurn(topics.map((t) => (mine.includes(t) ? { ...t, by: dated ? date : 0 } : t))).map((t): Ahead => ({
      id: t.id, kind: t.kind, keep: t.keep, by: t.by > now ? Math.max(1, dayOf(t.by, tz) - today) : 0, fresh: fresh.results.filter((f) => f.topic === t.id),
      held: (byTopic.get(t.id) ?? []).map(([, kind, s, f, d, at, due, reps, state, step, rung, times]): Upheld => ({ kind, s, f, d, ago: Math.max(0, today - dayOf(at, tz)), due: dayOf(due, tz) - today, reps, solid: state === 2, step: !!step, rung, times })),
    })),
  };
  // With a date the question is what it takes to be ready, even if that is more than the minutes they have.
  const within = ahead(coming, end, only); let without: typeof within | undefined; const unmet = fresh.results.reduce((n, f) => n + (!only || f.topic === only ? f.n : 0), 0), mayWait = unmet * (1 - end / nights) + 0.5;
  const mean = (n: number[]) => Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 100) / 100, take = (keep?: number) => { const plan = within(keep), fits = !dated || plan.left <= mayWait, days = fits ? plan : (without ??= ahead({ ...coming, minutes: Infinity }, end, only))(keep); return { fits, minutes: mean(days.minutes), reviews: mean(days.reviews) }; };
  // Without a strength in the question every topic is kept as it is. Where they differ, the answer names their average.
  const keeps = mine.length ? mine.map((t) => t.keep) : [0.9], keep = o.keep ?? (new Set(keeps).size === 1 ? keeps[0] : undefined), own = take(keep);
  return {
    keep: keep ?? mean(keeps), minutes: own.minutes, reviews: own.reviews, options: LEVELS.map((k) => ({ keep: k, minutes: k === keep ? own.minutes : take(k).minutes })),
    ...(dated ? { by: { days: nights, newPerDay: Math.round((unmet / nights) * 100) / 100, fits: own.fits } } : {}),
  };
}
