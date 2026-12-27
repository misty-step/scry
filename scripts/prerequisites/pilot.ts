/** A separate sitting, using the same operations as the terminal. No change to the normal planner. */
import type { Api } from '../../src/cli/api.ts';
import { dayOf } from '../../src/shared/memory.ts';
import type { Answered, IdeaFull, Outcome, Question, Reply, Result, Step, Study } from '../../src/shared/types.ts';

export interface Desk {
  ask(question: Question): Promise<{ reply: Reply; took: number }>;
  read(words: string, kind: 'lesson' | 'feedback'): Promise<number>;
}
interface Attempt { question: string; id: string; at: number; outcome: Outcome; ms: number }
export interface Trial {
  target: string; needs: string; misses: [number, number]; miss: string; probe: string;
  extra?: Attempt; retry?: Attempt; tomorrow?: Attempt; lessonMs?: number;
}
export interface Pair {
  day: number; tz: string; topic: string; match: string; first: 'standard' | 'prerequisite';
  standard: Trial; prerequisite: Trial;
}
interface Candidate { trial: Trial; step: Step; extra: Question; match: string }

const free = (q: Question) => q.body.kind === 'recall' && q.rung === 3 && !q.media;
const canAsk = (q: Question) => !q.media && (q.body.kind === 'choose' || q.body.kind === 'recall');
const order = (p: Pair) => p.first === 'standard' ? [p.standard, p.prerequisite] : [p.prerequisite, p.standard];

export async function pilot(api: Pick<Api, 'call'>, desk: Desk, pairs: Pair[], save: () => void, coin = () => Math.random() < 0.5) {
  const { tz } = await api.call<{ tz: string }>('me');
  const { at } = await api.call<{ at: number }>('know', { limit: 1 });
  const day = dayOf(at, tz);
  const idea = (id: string) => api.call<IdeaFull & { lastLessonAt?: number }>('idea', { id, practice: true });
  const steps = async () => (await api.call<Study>('study', { n: 40 })).steps;
  const history = async (id: string) => (await api.call<{ answers: Answered[] }>('history', { idea: id, limit: 3 })).answers;
  async function ask(q: Question, because: string): Promise<Attempt> {
    const { reply, took } = await desk.ask(q);
    const r = await api.call<Result>('answer', { question: q.id, reply, took, because, key: crypto.randomUUID() });
    const read = await desk.read([r.outcome === 'right' ? 'Right' : r.outcome === 'close' ? 'Close' : 'Not yet', r.answer, r.why].filter(Boolean).join('\n'), 'feedback');
    return { question: q.id, at: r.at, id: r.id, outcome: r.outcome, ms: took + read };
  }

  // Check for the first attempt before showing any new lesson, choices or hint.
  for (const pair of pairs) {
    if (pair.day + 1 !== day || pair.tz !== tz) continue;
    for (const t of order(pair)) {
      if (!t.retry || t.tomorrow) continue;
      const [last, missed, earlier] = await history(t.target);
      if (last?.id !== t.retry.id || last.outcome !== t.retry.outcome || missed?.id !== t.miss ||
          missed.outcome !== 'miss' || earlier?.outcome !== 'miss' || earlier.at !== t.misses[0]) continue;
      const i = await idea(t.target), q = i.questions.find((x) => x.id === t.probe && free(x));
      if (!q || i.archived || (i.lastLessonAt ?? 0) > t.retry.at) continue;
      t.tomorrow = await ask(q, 'pilot-recall');
      save();
    }
  }

  if (pairs.length >= 30) return;
  const used = new Set(pairs.flatMap((p) => order(p).flatMap((t) => [t.target, t.needs])));
  const waiting: Candidate[] = [];
  for (const step of await steps()) {
    const target = step.idea.id;
    if (step.because !== 'easier' || used.has(target) || (step.do === 'ask' && !canAsk(step.question))) continue;
    const i = await idea(target), m = i.memory;
    if (!m || m.misses !== 2 || i.archived) continue;
    const [last, prev] = await history(target);
    if (last?.outcome !== 'miss' || prev?.outcome !== 'miss' || dayOf(prev.at, tz) !== day || dayOf(last.at, tz) !== day) continue;
    const probe = i.questions.find(free);
    if (!probe || (step.do === 'ask' && !i.questions.some((q) => q.id === step.question.id))) continue;
    let extra: Question | undefined;
    for (const { how, idea: b } of i.near) {
      if (how !== 'needs' || b.id === target || b.topic !== i.topic || used.has(b.id) || b.archived || !b.memory?.reps || b.memory.misses) continue;
      extra = (await idea(b.id)).questions.find(free);
      if (extra) break;
    }
    if (!extra) continue;
    const needs = extra.idea;
    const kind = step.do === 'ask' ? step.question.body.kind + step.question.rung : 'lesson';
    const match = [i.topic, i.kind, m.reps, m.rung, kind].join('/');
    const current: Candidate = { trial: { target, misses: [prev.at, last.at], miss: last.id, needs, probe: probe.id }, step, extra, match };
    const other = waiting.find((c) => c.match === match && new Set([c.trial.target, c.trial.needs, target, needs]).size === 4);
    if (!other) { waiting.push(current); continue; }

    // Fix assignment before either outcome. Interrupted pairs stay incomplete and never get redrawn.
    const first = coin() ? 'standard' : 'prerequisite';
    const pair: Pair = { day, tz, topic: i.topic, match, first,
      standard: first === 'standard' ? other.trial : current.trial,
      prerequisite: first === 'prerequisite' ? other.trial : current.trial };
    pairs.push(pair);
    save();
    for (const { trial: t, step: s, extra: q } of [other, current]) {
      if ((await history(t.target))[0]?.id !== t.miss) return;
      if (s.do === 'learn') {
        const words = s.lesson?.body.kind === 'steps' ? s.lesson.body.steps.map((x) => x.say).join('\n') : s.text || s.idea.claim;
        if (!words) return;
        t.lessonMs = await desk.read(words, 'lesson');
        await api.call('learned', { idea: t.target, lesson: s.lesson?.id, took: t.lessonMs });
      }
      const retry = s.do === 'ask' ? s : (await steps()).find((x) => x.idea.id === t.target);
      if (retry?.do !== 'ask' || retry.because !== 'easier' || !canAsk(retry.question)) return;
      if (s.do === 'learn' && !(await idea(t.target)).questions.some((x) => x.id === retry.question.id)) return;
      if (t === pair.prerequisite) {
        t.extra = await ask(q, 'pilot-prerequisite');
        save();
      }
      t.retry = await ask(retry.question, retry.because);
      save();
    }
    return pair;
  }
}
