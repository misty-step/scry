/** A plan with everything needed to show it, and the day in numbers. */
import { hideAnswer } from '../../shared/judge.ts';
import { nextDay, recallAt } from '../../shared/memory.ts';
import type { Body, Question, Step, Today, TopicRef } from '../../shared/types.ts';
import { ideaCard, ideaRows, lesson as lessonOf, memoryOf, question as questionOf, type QuestionRow, type TopicRow } from '../db/rows.ts';
import type { Ctx } from '../env.ts';
import { coming, EARLY, plan, usable, type PlanIdea, type Planned } from './planner.ts';
import type { Reading } from './read.ts';

const refOf = (t: TopicRow): TopicRef => ({ id: t.id, title: t.title, ink: t.ink, kind: t.kind, keep: t.keep });
const closest = (i: PlanIdea, rung: number, ok: (kind: string) => boolean) => i.questions.filter((q) => usable(q) && ok(q.kind)).sort((a, b) => Math.abs(a.rung - rung) - Math.abs(b.rung - rung) || a.askedAt - b.askedAt)[0]?.id;

export async function show(ctx: Ctx, r: Reading, planned: Planned[]): Promise<Step[]> {
  if (!planned.length) return [];
  const known = new Map(r.input.ideas.map((i) => [i.id, i])), list = (ids: (string | undefined)[]) => JSON.stringify([...new Set(ids.filter(Boolean))]);
  // Before a first lesson: something to guess at, and something harder for whoever says they know it already.
  const around = new Map(planned.filter((p) => p.do === 'learn' && p.because === 'new').map((p) => { const i = known.get(p.idea)!; return [p.idea, { guess: closest(i, 1, (k) => k === 'choose'), prove: (i.kind === 'line' ? closest(i, 4, (k) => k === 'recite') : undefined) ?? closest(i, 4, (k) => k !== 'choose') }]; }));
  const [ideas, rest] = await Promise.all([ideaRows(ctx, 'i.id IN (SELECT value FROM json_each(?))', list(planned.map((p) => p.idea))), ctx.db.batch([
    ctx.db.prepare('SELECT * FROM question WHERE id IN (SELECT value FROM json_each(?))').bind(list([...planned.map((p) => p.question), ...[...around.values()].flatMap((a) => [a.guess, a.prove])])),
    ctx.db.prepare(`SELECT * FROM lesson WHERE state='ready' AND deleted_at=0 AND (id IN (SELECT value FROM json_each(?1)) OR (purpose='teach' AND kind='steps' AND idea IN (SELECT value FROM json_each(?2)))) ORDER BY created_at`).bind(list(planned.map((p) => p.lesson)), list([...around.keys()])),
  ])]);
  const row = new Map(ideas.map((i) => [i.id, i])), questions = new Map((rest[0]!.results as unknown as QuestionRow[]).map((q) => [q.id, questionOf(q)])), lessons = (rest[1]!.results as unknown as Parameters<typeof lessonOf>[0][]).map(lessonOf), get = (id?: string) => (id ? questions.get(id) ?? null : null);
  return planned.flatMap((p): Step[] => {
    const i = row.get(p.idea); if (!i) return [];
    const topic = refOf(r.topics.get(i.topic)!), idea = ideaCard(i), key = `${p.do}:${p.idea}:${r.turns}`, memory = memoryOf(i);
    if (p.do === 'learn') { const l = p.lesson ? lessons.find((x) => x.id === p.lesson) : lessons.findLast((x) => x.idea === p.idea && x.purpose === 'teach'), a = around.get(p.idea); return [{ do: 'learn', key, because: p.because === 'easier' ? 'easier' : 'new', idea, topic, lesson: l ?? null, text: i.text, guess: get(a?.guess), prove: get(a?.prove) }]; }
    const asked = get(p.question), question = p.hide && asked?.body.kind === 'recite' ? { ...asked, body: { ...asked.body, hide: p.hide } } : asked;
    return question ? [{ do: 'ask', key, because: p.because, idea, topic, question, recall: memory ? recallAt(memory, ctx.now, r.day.mind) : null, ...(p.hide === 'some' ? { gaps: r.gaps.get(p.idea) ?? [] } : {}) }] : [];
  });
}

/** What an agent gets: enough to ask, and nothing that would answer. A picture comes without the words that describe it. */
export function veil(s: Step): Step {
  if (s.do === 'learn') return { ...s, guess: null, prove: null };
  const { id, rung, prompt, body, media } = s.question;
  return { do: s.do, because: s.because, idea: { id: s.idea.id, topic: s.idea.topic }, topic: s.topic, question: { id, rung, prompt, body: hideAnswer(body) as Body, ...(media ? { media: { kind: media.kind, src: media.src } } : {}) } as Partial<Question> } as Step;
}

/** The day so far, and what else there is once it is done. */
export async function summary(ctx: Ctx, r: Reading, day: Planned[], only?: string): Promise<Today> {
  // What was due and did not fit, and what is new, come tomorrow, before anything else is due.
  const tomorrow = nextDay(ctx.now, ctx.tz), done = new Set([...day.map((p) => p.idea), ...r.day.today.map((l) => l.idea)]), waits = r.day.ideas.some((i) => i.memory?.reps && i.memory.due < tomorrow && !done.has(i.id) && i.questions.some(usable)) || coming(r.day, 1).length > 0;
  return { minutes: r.day.minutes, spent: Math.round(r.day.spent * 10) / 10, answered: r.answered, learned: r.learned, kept: r.kept, left: day.length, next: waits ? tomorrow : r.next, offer: await offer(ctx, r, day, only) };
}
/**
 * Something new first, then a topic that is waiting its turn, then a look at the weakest before they are due. After studying one topic by
 * name, what is due today in the others comes before all of that, and its own next idea before anyone else's.
 */
async function offer(ctx: Ctx, r: Reading, day: Planned[], only = ''): Promise<Today['offer']> {
  const topicOf = (p: Planned) => r.day.ideas.find((i) => i.id === p.idea)!.topic, rest = only ? day.filter((p) => topicOf(p) !== only) : [], due = rest.filter((p) => p.do === 'ask').length;
  if (due) return { do: 'rest', count: due };
  const today = new Set(day.filter((p) => !rest.includes(p)).map((p) => p.idea)), news = (input: Reading['input']) => plan({ ...input, more: true, first: undefined }).filter((p) => p.do === 'learn' && p.because === 'new' && !today.has(p.idea));
  const own = only ? news(r.input) : [], fresh = own.length ? own : news(r.day);
  if (fresh[0]) { const [i] = await ideaRows(ctx, 'i.id=?', fresh[0].idea), topic = topicOf(fresh[0]); if (i) return { do: 'learn', topic: refOf(r.topics.get(topic)!), idea: ideaCard(i), count: fresh.filter((p) => topicOf(p) === topic).length }; }
  const queued = [...r.topics.values()].find((t) => t.state === 'queued'); if (queued) return { do: 'start', topic: refOf(queued) };
  const met = new Set(r.day.today.map((l) => l.idea)), early = r.day.ideas.filter((i) => i.memory?.reps && !met.has(i.id) && !today.has(i.id) && i.questions.some(usable)).length;
  return early ? { do: 'ahead', count: Math.min(EARLY, early) } : { do: 'add' };
}
