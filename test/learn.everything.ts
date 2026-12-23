/** The input for a plan, made the simple way: by reading every row there is. Slow, and easy to believe. */
import { weight, type Look, type PlanIdea, type PlanInput, type PlanQuestion, type PlanTopic } from '../src/server/learn/planner.ts';
import { memoryOf, shown, type MemoryRow, type TopicRow } from '../src/server/db/rows.ts';
import type { Ctx } from '../src/server/env.ts';
import { DAY, dayStart } from '../src/shared/memory.ts';
import type { Body, IdeaKind, Outcome, Part, QuestionKind } from '../src/shared/types.ts';

interface Q { id: string; idea: string; kind: QuestionKind; rung: number; asked_at: number; origin: string; parts: string; body: string }

export async function everything(ctx: Ctx, o: { topic?: string; more?: boolean; first?: string }, like: PlanInput): Promise<PlanInput> {
  const all = async <T>(sql: string) => (await ctx.db.prepare(sql).all<T>()).results, { now } = ctx, start = dayStart(now, ctx.tz), topics = (await all<TopicRow>('SELECT * FROM topic WHERE deleted_at=0 AND archived_at=0')).filter((t) => (o.topic ? t.id === o.topic && t.state !== 'making' : t.state === 'learning'));
  const ideas = (await all<Partial<MemoryRow> & { id: string; topic: string; position: number; kind: IdeaKind; taught_at: number }>('SELECT i.id, i.topic, i.position, i.kind, i.taught_at, m.* FROM idea i LEFT JOIN memory m ON m.idea=i.id WHERE i.deleted_at=0 AND i.archived_at=0')), byId = new Map(ideas.map((i) => [i.id, i])), has = (id: string) => byId.get(id)?.reps != null;
  const questions = Map.groupBy(await all<Q>(`SELECT * FROM question WHERE state='ready' AND deleted_at=0`), (q) => q.idea), links = await all<{ a: string; b: string; how: string }>('SELECT * FROM link'), looks = await all<{ idea: string; at: number; answer: string; question: string; outcome: Outcome | 'void' }>('SELECT * FROM evidence ORDER BY at, answer'), taught = await all<{ idea: string; at: number; lesson: string; help: number; asked: number }>('SELECT * FROM taught ORDER BY at'), lessons = await all<{ id: string; idea: string; purpose: string; created_at: number }>(`SELECT * FROM lesson WHERE state='ready' AND deleted_at=0 ORDER BY created_at`), origin = new Map([...questions.values()].flat().map((q) => [q.id, q.origin]));
  const real = looks.filter((l) => l.outcome !== 'void'), lastAt = (idea: string) => Math.max(0, ...real.filter((l) => l.idea === idea).map((l) => l.at));
  const planIdeas = ideas.map((i): PlanIdea => {
    const t = topics.find((x) => x.id === i.topic), before = ideas.filter((x) => x.topic === i.topic && x.position < i.position).sort((a, b) => a.position - b.position).at(-1), needs = links.filter((l) => l.a === i.id && l.how === 'needs');
    return {
      id: i.id, topic: i.topic, position: i.position, kind: i.kind, memory: shown(memoryOf(i)), taught: i.taught_at > 0, help: lessons.filter((l) => l.idea === i.id && l.purpose === 'help' && l.created_at > lastAt(i.id) && l.created_at > start - 30 * DAY && !taught.some((x) => x.idea === i.id && x.lesson === l.id)).at(-1)?.id ?? '',
      ready: (t?.kind !== 'text' || !before || (has(before.id) && !before.misses)) && needs.every((l) => has(l.b) || !byId.has(l.b)), like: links.filter((l) => l.how === 'like').flatMap((l) => (l.a === i.id ? [l.b] : l.b === i.id ? [l.a] : [])),
      questions: (questions.get(i.id) ?? []).map((q): PlanQuestion => { const body = JSON.parse(q.body) as Body, own = body.kind === 'spell' ? body.units.map((u) => u.idea) : (JSON.parse(q.parts) as Part[]).flatMap((p) => p.idea ?? []), tests = [...new Set([...own, i.id])]; return { id: q.id, kind: q.kind, rung: q.rung, askedAt: q.asked_at, tests, ready: tests.every((x) => x === i.id && body.kind !== 'spell' ? true : has(x)), apart: q.origin.startsWith('apart:') ? q.origin.split(':')[2]! : '', missed: real.filter((l) => l.question === q.id).at(-1)?.outcome === 'miss' }; }),
    };
  });
  const acts = [...[...Map.groupBy(real.filter((l) => l.at >= start), (l) => l.answer).values()].map((of) => ({ at: of[0]!.at, looks: of.map((l) => ({ idea: l.idea, outcome: l.outcome as Look['outcome'], apart: !!origin.get(l.question)?.startsWith('apart:') })) })), ...taught.filter((t) => t.at >= start).map((t) => ({ at: t.at, looks: [{ idea: t.idea, outcome: (t.help ? 'helped' : 'taught') as Look['outcome'], apart: false }] }))].sort((a, b) => a.at - b.at);
  const planTopics = topics.map((t): PlanTopic => { const own = ideas.filter((i) => i.topic === t.id); return { id: t.id, kind: t.kind, keep: t.keep, position: t.position, by: t.by, fresh: t.by > now ? own.filter((i) => !i.taught_at).length : 0, half: own.reduce((n, i) => n + (i.reps != null ? (i.state === 1 && !i.solid ? weight(i.kind) : 0) : taught.some((x) => x.idea === i.id && !x.asked) ? weight(i.kind) : 0), 0) }; });
  return { ...like, topics: planTopics, ideas: planIdeas, today: acts.flatMap((a, turn) => a.looks.map((l) => ({ ...l, turn }))), lastSeen: Math.max(0, ...(await all<{ at: number }>('SELECT at FROM answer')).map((a) => a.at).filter((at) => at < start)), first: o.first, more: o.more };
}
