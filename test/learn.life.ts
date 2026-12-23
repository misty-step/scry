/** A made-up person who studies every day, so that a month can be read in a second. They remember exactly as well as the model thinks, by a lot that is always drawn the same way. */
import { DAY, dayOf, HOUR, MINUTE, recallAt, startOf, type Mind } from '../src/shared/memory.ts';
import type { IdeaKind, Outcome, QuestionKind, TopicKind } from '../src/shared/types.ts';
import type { Coming } from '../src/server/learn/ahead.ts';
import { USUAL } from '../src/server/learn/pace.ts';
import { plan, weight, type Look, type PlanIdea, type PlanInput, type Planned, type PlanQuestion, type PlanTopic } from '../src/server/learn/planner.ts';
import { learn, type Held } from '../src/server/learn/schedule.ts';

export interface LifeIdea { id: string; topic: string; kind: IdeaKind; needs?: string[]; like?: string[]; memory?: Held | null; questions?: Partial<PlanQuestion>[] }
export interface Day { day: number; due: number; fresh: number; asked: number; minutes: number; recalled: number; first: number; left: number; did: string[] }
export interface Options { minutes?: number; keep?: number; days?: number; /** Hour they sit down */ hour?: number; off?: number[]; /** 1: as well as the model thinks. 2: forgets twice as fast */ forgets?: number; /** How they remember, once Scry has learned it */ mind?: Mind; seed?: number; topics: { id: string; kind: TopicKind; by?: number; keep?: number }[]; tz?: string }

export const START = Date.UTC(2026, 0, 5, 12);
/** A repeatable dice. */
export function dice(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }

const Q = (id: string, kind: QuestionKind, rung: number): PlanQuestion => ({ id, kind, rung, askedAt: 0, tests: [], ready: true, apart: '', missed: false });
/** What gets written for an idea of each kind. */
const written = (i: LifeIdea): PlanQuestion[] => (i.questions?.length ? i.questions.map((q, n) => ({ ...Q(`${i.id}/${n}`, 'recall', 3), ...q })) : i.kind === 'line' ? [1, 2, 3].map((r) => Q(`${i.id}/${r}`, 'recite', r)) : i.kind === 'concept' ? [Q(i.id + '/1', 'choose', 1), Q(i.id + '/3', 'recall', 3), Q(i.id + '/4', 'recall', 4), Q(i.id + '/5', 'recall', 5)] : [Q(i.id + '/1', 'choose', 1), Q(i.id + '/3', 'recall', 3)]).map((q) => ({ ...q, tests: q.tests.length ? q.tests : [i.id] }));

/** Live through some days. Every step is what the real planner says comes next, and memory moves by the real scheduler. */
export function life(list: LifeIdea[], o: Options): { days: Day[]; memory: Map<string, Held>; ideas: (PlanIdea & { memory: Held | null })[] } {
  const tz = o.tz ?? 'America/Chicago', luck = dice(o.seed ?? 1), minutes = o.minutes ?? 10, day0 = dayOf(START, tz), out: Day[] = [];
  const ideas = list.map((i, n): PlanIdea & { memory: Held | null } => ({ id: i.id, topic: i.topic, position: n, kind: i.kind, memory: i.memory ?? null, taught: !!i.memory, ready: true, like: i.like ?? [], questions: written(i), help: '' })), byId = new Map(ideas.map((i) => [i.id, i])), needs = new Map(list.map((i) => [i.id, i.needs ?? []]));
  const topics = (): PlanTopic[] => o.topics.map((t, n) => ({ id: t.id, kind: t.kind, keep: t.keep ?? o.keep ?? 0.9, position: n, by: t.by ?? 0, fresh: ideas.filter((i) => i.topic === t.id && !i.taught && !i.memory).length, half: ideas.filter((i) => i.topic === t.id && (i.memory ? i.memory.state === 1 && !i.memory.solid : i.taught)).reduce((n, i) => n + weight(i.kind), 0) }));
  const ready = (i: PlanIdea) => { const t = o.topics.find((x) => x.id === i.topic)!; if (t.kind !== 'text') return needs.get(i.id)!.every((n) => byId.get(n)?.memory?.reps); const before = ideas.filter((x) => x.topic === i.topic && x.position < i.position).at(-1); return !before || (!!before.memory && !before.memory.misses); };
  let lastSeen = 0;
  for (let d = 0; d < (o.days ?? 30); d++) {
    if (o.off?.includes(d)) continue;
    const today: Look[] = [], did: string[] = []; let now = startOf(day0 + d, tz) + ((o.hour ?? 19) - 4) * HOUR, spent = 0, fresh = 0, asked = 0, first = 0, recalled = 0, turn = 0;
    const due = ideas.filter((i) => i.memory && i.memory.due <= now).length; let next: Planned | undefined, guard = 0, left = 0;
    for (;;) {
      if (guard++ > 2000) throw new Error('the day never ends');
      for (const i of ideas) { i.ready = ready(i); for (const q of i.questions) q.ready = q.tests.every((t) => t === i.id || byId.get(t)?.memory); }
      const input: PlanInput = { now, tz, pace: USUAL, minutes, spent, topics: topics(), ideas, today, lastSeen, mind: o.mind }, all = plan(input); next = all[0]; if (!next) break; left = all.length - 1;
      const i = byId.get(next.idea)!;
      if (next.do === 'learn') { i.taught = true; if (next.because === 'easier') i.help = ''; else fresh++; today.push({ idea: i.id, turn: turn++, outcome: next.because === 'easier' ? 'helped' : 'taught', apart: false }); const ms = USUAL.learn(i.kind) * (0.7 + 0.6 * luck()); now += ms; spent += ms / MINUTE; did.push(next.because === 'easier' ? `help ${i.id}` : `learn ${i.id}`); continue; }
      const q = i.questions.find((x) => x.id === next!.question)!, t = turn++, ms = (USUAL.ask(q.kind, q.rung) + USUAL.read) * (0.6 + 0.8 * luck()); now += ms; spent += ms / MINUTE; asked++;
      const said: string[] = [];
      for (const id of q.tests) {
        const x = byId.get(id)!, before = x.memory, sameDay = !!before && dayOf(before.at, tz) === dayOf(now, tz);
        const chance = !before ? 0.92 : sameDay ? 0.85 : recallAt(before, before.at + (now - before.at) * (o.forgets ?? 1), o.mind), outcome: Outcome = luck() < chance ? 'right' : 'miss';
        x.memory = learn(x.kind === 'line' ? x.topic : id, before, { at: now, tz, outcome }, o.topics.find((y) => y.id === x.topic)!.keep ?? o.keep ?? 0.9, 0, o.mind)!; today.push({ idea: id, turn: t, outcome, apart: !!q.apart });
        if (before && !sameDay) { first++; if (outcome !== 'miss') recalled++; } said.push(outcome === 'miss' ? id + ' missed' : id); q.missed = outcome === 'miss';
      }
      q.askedAt = now; did.push(`${next.because} ${said.join('+')}`);
    }
    void left; if (turn) lastSeen = now;
    out.push({ day: d + 1, due, fresh, asked, minutes: spent, recalled, first, left: ideas.filter((i) => i.memory && i.memory.due <= now && !today.some((l) => l.idea === i.id)).length, did });
  }
  return { days: out, memory: new Map(ideas.filter((i) => i.memory).map((i) => [i.id, i.memory!])), ideas };
}

/** The month as a table to read. */
export const diary = (days: Day[]) => ['day  due  new  asked  min  recalled  waits', ...days.map((d) => [String(d.day).padStart(3), String(d.due).padStart(4), String(d.fresh).padStart(4), String(d.asked).padStart(6), d.minutes.toFixed(1).padStart(5), (d.first ? `${Math.round((d.recalled / d.first) * 100)}%` : '–').padStart(8), String(d.left).padStart(6)].join(' '))].join('\n');

/** The same start, as the forecast is told it. */
export function comingOf(ideas: (PlanIdea & { memory: Held | null })[], o: Options, now = START): Coming {
  const tz = o.tz ?? 'America/Chicago', today = dayOf(now, tz), asks = new Map<string, Coming['asks'][number]>();
  for (const i of ideas) for (const q of i.questions) { const key = `${i.kind} ${q.kind} ${q.rung}`; asks.set(key, { of: i.kind, kind: q.kind, rung: q.rung, n: (asks.get(key)?.n ?? 0) + 1, ideas: ideas.filter((x) => x.kind === i.kind).length }); }
  return { minutes: o.minutes ?? 10, pace: USUAL, mind: o.mind, asks: [...asks.values()], topics: o.topics.map((t) => {
    const own = ideas.filter((i) => i.topic === t.id), fresh: { kind: IdeaKind; n: number }[] = []; for (const i of own) if (!i.memory) { if (fresh.at(-1)?.kind === i.kind) fresh.at(-1)!.n++; else fresh.push({ kind: i.kind, n: 1 }); }
    return { id: t.id, kind: t.kind, keep: t.keep ?? o.keep ?? 0.9, by: t.by ? dayOf(t.by, tz) - today : 0, fresh, held: own.flatMap((i) => (i.memory ? [{ kind: i.kind, s: i.memory.s, f: i.memory.f, d: i.memory.d, ago: today - dayOf(i.memory.at, tz), due: dayOf(i.memory.due, tz) - today, rung: i.memory.rung, reps: i.memory.reps, solid: i.memory.state === 2, step: !!i.memory.step, times: 1 }] : [])) };
  }) };
}
